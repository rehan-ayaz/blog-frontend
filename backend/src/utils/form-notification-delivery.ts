import { query } from "../db/pool.js";
import { deliverAdminNotification, getSmtpConfig } from "./smtp.js";

export async function sendLoggedFormNotifications(
  submissionId: number,
  ids: number[],
  message: { recipients: string[]; subject: string; text: string; html?: string; replyTo?: string }
) {
  if (!ids.length) return;
  let status: "smtp_off" | "smtp_failed" | undefined;
  let accepted: string[] = [];
  try {
    const config = await getSmtpConfig();
    if (!config.enabled) status = "smtp_off";
    else accepted = await deliverAdminNotification(config, message);
  } catch {
    status = "smtp_failed";
  }
  await query(
    "UPDATE form_notification_logs SET status = COALESCE($1::varchar, CASE WHEN lower(recipient) = ANY($2::text[]) THEN 'smtp_sent' ELSE 'smtp_failed' END) " +
    "WHERE submission_id = $3 AND id=ANY($4::int[]) AND status='smtp_pending'",
    [status ?? null, accepted, submissionId, ids]
  );
}
