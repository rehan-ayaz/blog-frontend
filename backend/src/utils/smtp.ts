import { lookup } from "node:dns/promises";
import nodemailer from "nodemailer";
import { z } from "zod";
import { env } from "../config/env.js";
import { query } from "../db/pool.js";
import { decryptSecret, encryptSecret } from "./crypto.js";

const storageKey = "contact_smtp_config";
const emailAddress = z.string().trim().max(254).email().refine((value) => !/[\r\n]/.test(value));
const hostName = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i;

function isolatedSmtpTest(): boolean {
  if (env.NODE_ENV !== "test" || process.env.CONTENTFLOW_SMTP_QA_LOOPBACK !== "true") return false;
  const db = new URL(env.DATABASE_URL);
  return ["localhost", "127.0.0.1"].includes(db.hostname) && db.port === "5433" &&
    /^\/contentflow_qa_\d{14}$/.test(db.pathname) && !!process.env.CONTENTFLOW_SMTP_QA_CA;
}

export const smtpInput = z.object({
  enabled: z.boolean(),
  host: z.string().trim().max(253).refine((v) => !v || hostName.test(v), "Enter an SMTP hostname."),
  port: z.number().int().refine((p) => [465, 587, 2525].includes(p) || (p === 2465 && isolatedSmtpTest()), "Use port 465, 587, or 2525."),
  username: z.string().trim().max(254).refine((v) => !/[\r\n]/.test(v)),
  password: z.string().max(512).optional(),
  clearPassword: z.boolean().optional(),
  fromEmail: z.union([z.literal(""), emailAddress]),
  fromName: z.string().trim().max(100).refine((v) => !/[\r\n]/.test(v))
}).strict();

const smtpStored = smtpInput.omit({ clearPassword: true }).extend({ password: z.string().max(512) });
export type SmtpConfig = z.infer<typeof smtpStored>;
export const smtpDefaults: SmtpConfig = {
  enabled: false, host: "", port: 587, username: "", password: "", fromEmail: "", fromName: ""
};

export class SmtpProblem extends Error {
  constructor(readonly kind: "invalid" | "dns" | "tls_auth" | "smtp_error" | "secret_unavailable") {
    super(kind);
  }
}

export function publicSmtpSettings(config: SmtpConfig) {
  const { password, ...safe } = config;
  return { ...safe, hasPassword: Boolean(password), configured: smtpReady(config) };
}

export function smtpReady(c: SmtpConfig): boolean {
  return Boolean(c.host && c.username && c.password && c.fromEmail);
}

export function combineSmtpSettings(input: z.infer<typeof smtpInput>, existing: SmtpConfig): SmtpConfig {
  const { clearPassword, password, ...rest } = input;
  return { ...rest, host: rest.host.toLowerCase(), password: clearPassword ? "" : password || existing.password };
}

export async function getSmtpConfig(): Promise<SmtpConfig> {
  const res = await query<{ value: unknown }>("SELECT value FROM settings WHERE key = $1 AND is_encrypted", [storageKey]);
  if (!res.rows.length) return smtpDefaults;
  try {
    const raw = res.rows[0]?.value;
    if (typeof raw !== "string") throw new Error();
    return smtpStored.parse(JSON.parse(decryptSecret(raw)));
  } catch {
    throw new SmtpProblem("secret_unavailable");
  }
}

export async function saveSmtpConfig(config: SmtpConfig) {
  if (config.enabled && !smtpReady(config)) throw new SmtpProblem("invalid");
  if (config.enabled) await resolveSmtpAddress(config.host, config.port);
  await query(
    "INSERT INTO settings (key, value, is_encrypted) VALUES ($1, $2::jsonb, TRUE) " +
    "ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, is_encrypted=TRUE, updated_at=NOW()",
    [storageKey, JSON.stringify(encryptSecret(JSON.stringify(config)))]
  );
}

export function splitRecipientList(value: unknown) {
  const raw = typeof value === "string" ? value.split(/[,\n;]+/).map((part) => part.trim()).filter(Boolean) : [];
  const emails = new Map<string, string>();
  let valid = raw.length <= 10;
  for (const part of raw.slice(0, 10)) {
    const parsed = emailAddress.safeParse(part);
    if (!parsed.success) { valid = false; continue; }
    emails.set(parsed.data.toLowerCase(), parsed.data);
  }
  return { valid, recipients: [...emails.values()] };
}

export function safeReplyTo(value: unknown): string | undefined {
  return emailAddress.safeParse(value).data;
}

export function isPublicSmtpIPv4(address: string): boolean {
  const bits = address.split(".");
  if (bits.length !== 4 || bits.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false;
  const [a, b, c] = bits.map(Number) as [number, number, number, number];
  return a > 0 && a < 224 && a !== 10 && a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113);
}

async function resolveSmtpAddress(host: string, port: number): Promise<string> {
  if (isolatedSmtpTest() && host === "smtp.qa.test" && port === 2465) return "127.0.0.1";
  if (!hostName.test(host) || ![465, 587, 2525].includes(port)) throw new SmtpProblem("invalid");
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const addresses = await Promise.race([
      lookup(host, { family: 4, all: true }),
      new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new SmtpProblem("dns")), 2500); })
    ]);
    if (!addresses.length || addresses.some((item) => !isPublicSmtpIPv4(item.address))) throw new SmtpProblem("dns");
    return addresses[0]!.address;
  } catch {
    throw new SmtpProblem("dns");
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function connect(config: SmtpConfig) {
  if (!smtpReady(config)) throw new SmtpProblem("invalid");
  const address = await resolveSmtpAddress(config.host, config.port);
  const qa = isolatedSmtpTest() && config.host === "smtp.qa.test" && config.port === 2465;
  const secure = config.port === 465 || qa;
  return nodemailer.createTransport({
    host: address,
    port: config.port,
    secure,
    requireTLS: !secure,
    tls: {
      servername: config.host,
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
      ...(qa ? { ca: process.env.CONTENTFLOW_SMTP_QA_CA } : {})
    },
    auth: { user: config.username, pass: config.password },
    connectionTimeout: 3500,
    greetingTimeout: 3500,
    socketTimeout: 5000,
    disableFileAccess: true,
    disableUrlAccess: true
  });
}

export async function verifySmtpConfig(config: SmtpConfig) {
  const transport = await connect(config);
  try {
    await transport.verify();
  } catch {
    throw new SmtpProblem("tls_auth");
  } finally {
    transport.close();
  }
}

export async function deliverAdminNotification(
  config: SmtpConfig,
  message: { recipients: string[]; subject: string; text: string; html?: string; replyTo?: string }
): Promise<string[]> {
  const transport = await connect(config);
  try {
    const result = await transport.sendMail({
      from: { address: config.fromEmail, name: config.fromName },
      ...(message.recipients.length === 1 ? { to: message.recipients[0]! } : { bcc: message.recipients }),
      envelope: { from: config.fromEmail, to: message.recipients },
      replyTo: message.replyTo,
      subject: message.subject.replace(/[\r\n]+/g, " ").slice(0, 255),
      text: message.text.slice(0, 32000),
      ...(message.html ? { html:message.html } : {})
    });
    return (result.accepted as Array<string | { address?: string }>).flatMap((entry) => {
      const address = typeof entry === "string" ? entry : entry.address;
      return address ? [address.toLowerCase()] : [];
    });
  } catch {
    throw new SmtpProblem("smtp_error");
  } finally {
    transport.close();
  }
}

export async function deliverSiteSmtpMessage(
  config: SmtpConfig,
  message: { recipient:string; subject:string; text:string; html?:string; replyTo?:string; idempotencyKey?:string }
): Promise<{status:"accepted"|"temporary"|"permanent"|"unknown";messageId?:string}> {
  let transport: Awaited<ReturnType<typeof connect>>;
  try { transport=await connect(config); }
  catch (e) {
    return {status:e instanceof SmtpProblem && e.kind==="invalid"?"permanent":"temporary"};
  }
  try {
    const result=await transport.sendMail({
      from:{address:config.fromEmail,name:config.fromName},
      to:message.recipient,
      envelope:{from:config.fromEmail,to:[message.recipient]},
      replyTo:message.replyTo,
      subject:message.subject.replace(/[\r\n]+/g," ").slice(0,255),
      text:message.text.slice(0,32000),
      ...(message.html ? { html:message.html } : {}),
      ...(message.idempotencyKey && /^[a-zA-Z0-9_-]{1,100}$/.test(message.idempotencyKey)
        ? {messageId:"<"+message.idempotencyKey+"@"+config.fromEmail.split("@").at(-1)+">"}:{})
    });
    if(!(result.accepted as Array<string|{address?:string}>).some(a=>(typeof a==="string"?a:a.address)?.toLowerCase()===message.recipient.toLowerCase())) {
      return {status:"permanent"};
    }
    return {status:"accepted",messageId:typeof result.messageId==="string"?result.messageId.slice(0,240):undefined};
  } catch(e) {
    const issue=e as {responseCode?:number;command?:string;code?:string};
    if(issue.responseCode && issue.responseCode>=500) return {status:"permanent"};
    if(issue.responseCode && issue.responseCode>=400) return {status:"temporary"};
    // Network failure after DATA is ambiguous; never auto-resend it.
    if(issue.command && /^(CONN|EHLO|HELO|STARTTLS|AUTH|MAIL FROM|RCPT TO)(?: |$)/i.test(issue.command)) {
      return {status:issue.code==="EAUTH"?"permanent":"temporary"};
    }
    return {status:"unknown"};
  } finally { transport.close(); }
}
