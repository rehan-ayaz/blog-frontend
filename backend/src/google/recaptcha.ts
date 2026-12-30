import type { FastifyReply } from "fastify";
import { z } from "zod";
import { env } from "../config/env.js";
import { pool, query } from "../db/pool.js";
import { decryptSecret, encryptSecret } from "../utils/crypto.js";
import type { collectSecurityDevice } from "../utils/security-device.js";
import { publicSecurityContext } from "../utils/security-context.js";
import { GoogleError } from "./client.js";
import { recaptchaAction, recaptchaSettings, type RecaptchaAction, type RecaptchaSettings } from "./recaptcha-contracts.js";

const fallback: RecaptchaSettings = { enabled: false, version: "enterprise", failureAction: "retry", developmentOnly: false, siteKey: "", minimumScore: 0.5, forms: ["contact", "comment", "newsletter"] };
export const recaptchaAvailable = env.GOOGLE_RECAPTCHA_API_ENABLED;
export const recaptchaTokenInput = z.string().min(1).max(8192).optional();
const expectedHost = new URL(env.NEXT_PUBLIC_SITE_URL).hostname;
const localDevelopment = env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(expectedHost);
const publicV2TestKey = "6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI";

function allowedDeployment(settings: RecaptchaSettings) {
  return (settings.siteKey !== publicV2TestKey && !settings.developmentOnly) || localDevelopment;
}
const assessmentResult = z.object({
  tokenProperties: z.object({ valid: z.boolean(), hostname: z.string(), action: recaptchaAction }),
  riskAnalysis: z.object({ score: z.number().min(0).max(1) })
});

const classicResult = z.object({ success: z.boolean(), hostname: z.string().optional(), challenge_ts: z.string().optional(),
  action: recaptchaAction.optional(), score: z.number().min(0).max(1).optional(), "error-codes": z.array(z.string()).optional() });

async function readProtection() {
  const { rows } = await query<RecaptchaSettings & { encrypted_secret: string | null; updated_at: string }>(`SELECT enabled, site_key AS "siteKey", version, minimum_score AS "minimumScore", failure_action AS "failureAction", development_only AS "developmentOnly", forms, encrypted_secret, updated_at
    FROM google_recaptcha_settings WHERE id`);
  const { encrypted_secret, updated_at, ...settings } = rows[0] ?? { ...fallback, encrypted_secret: null, updated_at: null };
  return { settings: recaptchaSettings.parse(settings), secret: encrypted_secret, updatedAt: updated_at };
}

function secretFor(settings: Pick<RecaptchaSettings, "siteKey" | "version">, encrypted: string | null | undefined) {
  if (!encrypted) return undefined;
  try {
    const credential = JSON.parse(decryptSecret(encrypted)) as { siteKey: string; version: string; secret: string };
    return credential.siteKey === settings.siteKey && credential.version === settings.version ? credential.secret : undefined;
  } catch { return undefined; }
}

export async function readRecaptcha() {
  const { settings, secret, updatedAt } = await readProtection();
  return { settings, available: allowedDeployment(settings) && (settings.version === "enterprise" ? recaptchaAvailable : Boolean(secretFor(settings, secret))),
    enterpriseAvailable: recaptchaAvailable, localDevelopment, secretConfigured: Boolean(secret), updatedAt };
}

export async function writeRecaptcha(settings: RecaptchaSettings, actor: number, secret?: string, device?: ReturnType<typeof collectSecurityDevice>) {
  if (settings.enabled && !allowedDeployment(settings)) throw new GoogleError("test_key_environment", 422, "Development reCAPTCHA settings are restricted to localhost outside production.");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const old = (await client.query<{ encrypted_secret: string | null }>("SELECT encrypted_secret FROM google_recaptcha_settings WHERE id FOR UPDATE")).rows[0];
    if (settings.enabled && settings.version !== "enterprise" && !secret && !secretFor(settings, old?.encrypted_secret)) {
      throw new GoogleError("secret_required", 422, "Enter the secret paired with this reCAPTCHA site key and version.");
    }
    if (settings.enabled && settings.version === "enterprise" && !recaptchaAvailable) {
      throw new GoogleError("api_disabled", 409, "Configure the Enterprise API in the backend before enabling protection.");
    }
    const encrypted = settings.version !== "enterprise" && secret
      ? encryptSecret(JSON.stringify({ siteKey: settings.siteKey, version: settings.version, secret })) : old?.encrypted_secret ?? null;
    await client.query(`INSERT INTO google_recaptcha_settings (enabled, site_key, minimum_score, forms, updated_by, version, encrypted_secret, failure_action, development_only)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (id) DO UPDATE SET enabled=EXCLUDED.enabled, site_key=EXCLUDED.site_key,
        minimum_score=EXCLUDED.minimum_score, forms=EXCLUDED.forms, updated_by=EXCLUDED.updated_by, version=EXCLUDED.version,
        encrypted_secret=EXCLUDED.encrypted_secret, failure_action=EXCLUDED.failure_action, development_only=EXCLUDED.development_only, updated_at=NOW()`,
    [settings.enabled, settings.siteKey, settings.minimumScore, settings.forms, actor, settings.version, encrypted, settings.failureAction, settings.developmentOnly]);
    await client.query(`INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details,ip_address,security_context)
      VALUES ($1,'google.recaptcha.settings','google_integration','recaptcha',$2::jsonb,$3,$4::jsonb)`,
    [actor, JSON.stringify({ enabled: settings.enabled, forms: settings.forms, version: settings.version, minimumScore: settings.minimumScore }),device?.ipAddress||"",JSON.stringify(publicSecurityContext({...device?.context,status:"success"}))]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export class Recaptcha {
  constructor(private readonly send: typeof fetch = fetch) {}

  async allow(reply: FastifyReply, action: RecaptchaAction, token?: string, explicitProtection = false): Promise<boolean> {
    const protection = await readProtection().catch(() => null);
    if (!protection) return this.unavailable(reply, "configuration_read");
    const { settings, secret: encrypted } = protection;
    // A saved Form Builder security field is an explicit opt-in, independent of
    // the built-in contact form's global checkbox. Never silently bypass it.
    if (!settings.enabled) return explicitProtection ? this.unavailable(reply) : true;
    if (!explicitProtection && !settings.forms.includes(action)) return true;
    if (!allowedDeployment(settings)) return this.unavailable(reply);

    const secret = settings.version === "enterprise" ? undefined : secretFor(settings, encrypted);
    if (settings.version === "enterprise" ? !recaptchaAvailable : !secret) return this.unavailable(reply, "configuration_credential");
    if (!token) {
      reply.code(400).send({ error: "Security verification is required. Reload the page and try again." });
      return false;
    }

    try {
      if (settings.version !== "enterprise" && secret) {
        const response = await this.send("https://www.google.com/recaptcha/api/siteverify", {
          method: "POST", body: new URLSearchParams({ secret, response: token }),
          redirect: "error", signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) return this.unavailable(reply, "provider_http");
        const result = classicResult.safeParse(await response.json());
        if (!result.success) return this.unavailable(reply, "provider_response");
        const verdict = result.data;
        if (verdict["error-codes"]?.some(code => ["missing-input-secret", "invalid-input-secret", "Over free quota."].includes(code))) return this.unavailable(reply, "provider_credentials_or_quota");
        const age = Date.now() - Date.parse(verdict.challenge_ts ?? "");
        if (verdict.success && !verdict["error-codes"]?.length && verdict.hostname?.toLowerCase() === expectedHost &&
          age >= -5000 && age <= 120000 && (settings.version !== "v3" || (verdict.action === action && (verdict.score ?? 0) >= settings.minimumScore))) return true;
        return this.denied(reply, settings.failureAction);
      }
      const response = await this.send(`https://recaptchaenterprise.googleapis.com/v1/projects/${env.GOOGLE_RECAPTCHA_PROJECT_ID}/assessments`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": env.GOOGLE_RECAPTCHA_API_KEY! },
        body: JSON.stringify({ event: { token, siteKey: settings.siteKey, expectedAction: action } }),
        redirect: "error",
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) return this.unavailable(reply, "provider_http");
      const result = assessmentResult.safeParse(await response.json());
      if (result.success) {
        const { tokenProperties, riskAnalysis } = result.data;
        if (tokenProperties.valid && tokenProperties.hostname.toLowerCase() === expectedHost &&
          tokenProperties.action === action && riskAnalysis.score >= settings.minimumScore) return true;
      }
      return this.denied(reply, settings.failureAction);
    } catch {
      return this.unavailable(reply, "provider_network_or_timeout");
    }
  }

  private denied(reply: FastifyReply, action: RecaptchaSettings["failureAction"]) {
    reply.code(403).send({ error: action === "retry" ? "Security verification failed. Try submitting the form again." : "Submission rejected because security verification failed." });
    return false;
  }

  private unavailable(reply: FastifyReply, reason = "configuration_unavailable") {
    reply.request?.log?.warn({ reason }, "reCAPTCHA verification unavailable");
    reply.code(503).send({ error: "Security verification is temporarily unavailable. Try again shortly." });
    return false;
  }
}
