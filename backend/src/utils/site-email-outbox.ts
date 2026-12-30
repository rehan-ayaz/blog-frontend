import { createHmac, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { query } from "../db/pool.js";
import { env } from "../config/env.js";
import { decryptSecret, encryptSecret } from "./crypto.js";
import { sendActiveSiteEmail } from "./email-profiles.js";

const mail = z.object({
  recipient: z.string().email().max(254), subject: z.string().max(255),
  text: z.string().max(32000), html: z.string().max(600000).optional(), replyTo: z.string().email().max(254).optional()
});
type Mail = z.infer<typeof mail>;
type MailEvent = "form_admin" | "form_reply" | "legacy_contact" | "newsletter_confirm";
type Result = Awaited<ReturnType<typeof sendActiveSiteEmail>>;
type Sender = typeof sendActiveSiteEmail;
type Claimed = { id: string; attempts: number; payload: string; created_at: Date };
type Processed = "deferred" | "accepted" | "failed" | "review" | "disabled";
const maxAttempts = 4;

export const visitorReply = { subject: "Thanks for your submission", text: "We received your submission. Thank you for getting in touch." };

export async function emailOutboxInstalled(): Promise<boolean> {
  const { rows } = await query<{ installed: boolean }>(
    "SELECT to_regclass('site_email_outbox') IS NOT NULL AND to_regclass('site_email_reply_limits') IS NOT NULL AS installed"
  );
  return rows[0]?.installed === true;
}

export async function claimReplyQuota(client: PoolClient, formId: number, recipient: string, ip: string): Promise<boolean> {
  // Privacy-preserving global recipient and IP cooldown plus per-form spam protection.
  // A transaction-local savepoint ensures the quota pair is all-or-nothing under concurrency.
  const hash = (kind: string, value: string) => createHmac("sha256", env.ENCRYPTION_KEY).update(kind + "\0" + value).digest("hex");
  const specs = [
    { id: hash("recipient", recipient.toLowerCase()), sec: 86400 },
    { id: hash("ip", ip), sec: 120 },
    { id: hash("form", String(formId)), sec: 20 }
  ].sort((a,b) => a.id.localeCompare(b.id));
  await client.query("SAVEPOINT site_email_reply_quota");
  for (const { id, sec } of specs) {
    const allowed = await client.query(
      "INSERT INTO site_email_reply_limits (id, expires_at) VALUES ($1, now() + ($2::int * interval '1 second')) " +
      "ON CONFLICT (id) DO UPDATE SET expires_at=EXCLUDED.expires_at WHERE site_email_reply_limits.expires_at <= now() RETURNING id",
      [id, sec]
    );
    if (!allowed.rowCount) {
      await client.query("ROLLBACK TO SAVEPOINT site_email_reply_quota");
      await client.query("RELEASE SAVEPOINT site_email_reply_quota");
      return false;
    }
  }
  await client.query("RELEASE SAVEPOINT site_email_reply_quota");
  return true;
}

export async function enqueueSiteEmail(client: PoolClient, event: MailEvent, message: Mail, notificationId?: number, expiresAt?: Date) {
  const payload = encryptSecret(JSON.stringify(mail.parse(message)));
  await client.query("INSERT INTO site_email_outbox (id, form_notification_id, submission_id, event, payload, expires_at) " +
    "VALUES ($1, $2, (SELECT submission_id FROM form_notification_logs WHERE id=$2), $3, $4, " +
    "LEAST(COALESCE($5::timestamptz, now() + interval '24 hours'), now() + interval '24 hours')) " +
    "ON CONFLICT (form_notification_id) DO NOTHING",
    [randomUUID(), notificationId ?? null, event, payload, expiresAt ?? null]);
}

export function deliveryTransition(result: Result, attempts: number): Processed {
  switch (result.status) {
    case "accepted": return "accepted";
    case "disabled": return "disabled";
    case "permanent": return "failed";
    case "temporary": return attempts < maxAttempts ? "deferred" : "failed";
    default: return "review";
  }
}

async function sweep() {
  // A worker can die after SMTP accepted a message. Never re-send a stale lease automatically.
  await query(`WITH changes AS (
    UPDATE site_email_outbox SET status=CASE WHEN status='sending' THEN 'review' ELSE 'failed' END,
      payload=NULL, lease_expires_at=NULL, updated_at=now()
    WHERE (status='sending' AND lease_expires_at < now()) OR
      (status IN ('queued','deferred') AND expires_at <= now())
    RETURNING form_notification_id, status
  ) UPDATE form_notification_logs l SET status=CASE c.status WHEN 'review' THEN 'smtp_review' ELSE 'smtp_failed' END
    FROM changes c WHERE l.id=c.form_notification_id`);
  await query("DELETE FROM site_email_reply_limits WHERE expires_at < now()");
  await query("DELETE FROM site_email_outbox WHERE created_at < now() - interval '30 days' " +
    "AND status NOT IN ('queued','deferred','sending')");
}

async function claim(): Promise<Claimed | undefined> {
  const r = await query<Claimed>(`WITH due AS (
    SELECT id FROM site_email_outbox WHERE status IN ('queued','deferred') AND next_attempt_at <= now() AND expires_at > now()
    ORDER BY next_attempt_at, created_at LIMIT 1 FOR UPDATE SKIP LOCKED
  ) UPDATE site_email_outbox o SET status='sending', attempts=o.attempts+1,
    lease_expires_at=now() + interval '4 minutes', updated_at=now()
    FROM due WHERE o.id=due.id RETURNING o.id,o.attempts,o.payload,o.created_at`);
  return r.rows[0];
}

async function finalize(job: Claimed, result: Result): Promise<Processed> {
  const status = deliveryTransition(result, job.attempts);
  const nextDelay = [60, 300, 1800][job.attempts - 1] ?? 1800;
  await query(`WITH changes AS (
    UPDATE site_email_outbox SET status=$2, provider=$3, provider_message_id=$4,
      payload=CASE WHEN $2='deferred' THEN payload ELSE NULL END,
      next_attempt_at=now() + ($5::int * interval '1 second'), lease_expires_at=NULL, updated_at=now()
    WHERE id=$1 AND status='sending' AND attempts=$6 RETURNING form_notification_id, status
  ) UPDATE form_notification_logs l SET status=CASE c.status
    WHEN 'accepted' THEN 'smtp_sent' WHEN 'deferred' THEN 'smtp_pending' WHEN 'disabled' THEN 'smtp_off'
    WHEN 'review' THEN 'smtp_review' ELSE 'smtp_failed' END
    FROM changes c WHERE l.id=c.form_notification_id`,
    [job.id, status, result.provider?.slice(0,64) ?? null, result.messageId?.slice(0,255) ?? null, nextDelay, job.attempts]);
  return status;
}

export async function drainSiteEmail(send: Sender = sendActiveSiteEmail, limit = 3) {
  await sweep();
  const counts = { accepted:0, deferred:0, failed:0, review:0, disabled:0 };
  const start = Date.now();
  for (let i=0; i<Math.max(0,Math.min(limit,10)) && Date.now()-start < 12000; i++) {
    const job = await claim();
    if (!job) break;
    let result: Result = { status:"permanent" };
    let message: Mail | undefined;
    try { message = mail.parse(JSON.parse(decryptSecret(job.payload))); } catch { /* corrupted data: permanent */ }
    if (message) {
      try { result = await send({ ...message, idempotencyKey: "contentflow-email-" + job.id }); }
      catch { result = { status:"unknown" }; }
    }
    const status = await finalize(job,result);
    counts[status]++;
  }
  return counts;
}

export async function recentSiteEmailDelivery() {
  const { rows } = await query(`SELECT o.event, o.status, o.provider, o.attempts, o.created_at, o.updated_at,
    COALESCE(s.form_name_snapshot, CASE o.event WHEN 'legacy_contact' THEN 'Contact' WHEN 'newsletter_confirm' THEN 'Newsletter confirmation' ELSE 'Form' END) AS form_name
    FROM site_email_outbox o LEFT JOIN form_notification_logs n ON n.id=o.form_notification_id
    LEFT JOIN form_submissions s ON s.id=n.submission_id ORDER BY o.created_at DESC LIMIT 25`);
  return rows;
}
