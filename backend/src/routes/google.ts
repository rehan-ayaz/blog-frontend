import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { corsOriginList, env } from "../config/env.js";
import { query } from "../db/pool.js";
import { GoogleClient, GoogleError, authorizeUrl, googleEnabled } from "../google/client.js";
import { googleService, googleSettings } from "../google/contracts.js";
import { GoogleIntegrations } from "../google/integrations.js";
import { readRecaptcha, writeRecaptcha } from "../google/recaptcha.js";
import { recaptchaUpdate } from "../google/recaptcha-contracts.js";
import { adsTxt, checkWebsiteVerification, googleVerificationFile, restoreOAuthSettings, saveWebsiteSettings } from "../google/website.js";
import { websiteSettings } from "../google/website-contracts.js";
import { authenticate, requireRole } from "../plugins/auth.js";
import { collectSecurityDevice } from "../utils/security-device.js";

const prefix = "/api/admin/google";
const cookieName = "cf_google_oauth";
const cookieOptions = { path: `${prefix}/oauth`, httpOnly: true, sameSite: "lax" as const, secure: env.NODE_ENV === "production" || Boolean(env.GOOGLE_REDIRECT_URI?.startsWith("https:")) };
const stateFormat = /^[a-zA-Z0-9_-]{43}$/;
const callbackSchema = z.object({ state: z.string().regex(stateFormat), code: z.string().min(1).max(4096).optional(), error: z.string().max(100).optional() });
const serviceFrom = (request: FastifyRequest) => {
  const result = googleService.safeParse((request.params as { service?: string }).service);
  if (!result.success) throw new GoogleError("invalid_service", 404, "Google integration not found.");
  return result.data;
};
const actorFrom = (request: FastifyRequest) => Number(request.authUser?.sub);

export async function googleRoutes(app: FastifyInstance, options: { client?: GoogleClient }) {
  const integrations = new GoogleIntegrations(options.client);
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof GoogleError) return reply.code(error.httpStatus).send({ error: error.message, code: error.code });
    const reported = error instanceof Error && "statusCode" in error ? error.statusCode : undefined;
    const status = typeof reported === "number" && reported >= 400 && reported < 500 ? reported : 503;
    return reply.code(status).send({ error: status === 503 ? "Google integration storage is unavailable." : "The integration request is invalid." });
  });

  app.get("/api/google/site-config", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    return integrations.siteConfig();
  });

  app.get<{ Params: { filename: string } }>("/api/google/verification/:filename", async (request, reply) => {
    const content = await googleVerificationFile(request.params.filename);
    return reply.header("Cache-Control", "no-store").type("text/plain; charset=utf-8").code(content === null ? 404 : 200).send(content ?? "");
  });

  app.get("/api/google/ads.txt", async (_request, reply) => reply.type("text/plain; charset=utf-8").send(await adsTxt()));

  app.get("/api/google/recaptcha/site-config", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    const { settings, available } = await readRecaptcha();
    return { config: settings.enabled ? { siteKey: settings.siteKey, forms: settings.forms, version: settings.version, available } : null };
  });

  await app.register(async (admin) => {
    admin.addHook("onRequest", async (_request, reply) => {
      reply.header("Cache-Control", "no-store");
      reply.header("Referrer-Policy", "no-referrer");
    });
    admin.addHook("preHandler", authenticate);
    admin.addHook("preHandler", requireRole(["admin"]));
    admin.addHook("preHandler", async (request, reply) => {
      const actor = actorFrom(request);
      if (!Number.isInteger(actor) || actor < 1 || actor > 2147483647) return reply.code(403).send({ error: "Administrator access required." });
      const { rowCount } = await query("SELECT 1 FROM users WHERE id=$1 AND role = 'admin' AND status='active'", [actor]);
      if (!rowCount) return reply.code(403).send({ error: "Administrator access required." });
      const origin = request.headers.origin;
      if (request.method !== "GET" && ((origin && !corsOriginList.includes(origin)) ||
        (!origin && request.headers["sec-fetch-site"] === "cross-site"))) return reply.code(403).send({ error: "Request origin is not allowed." });
    });

    admin.get("/integrations", async () => ({ items: await integrations.overview() }));

    admin.get("/:service/report", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request) => {
      const service = serviceFrom(request);
      if (service !== "search_console" && service !== "ga4") throw new GoogleError("invalid_service", 404, "Reports are unavailable for this integration.");
      const params = z.object({ days: z.enum(["7", "28", "90"]).default("28") }).strict().safeParse(request.query);
      if (!params.success) throw new GoogleError("invalid_report_range", 400, "Choose 7, 28 or 90 days.");
      const days = params.data.days === "7" ? 7 : params.data.days === "90" ? 90 : 28;
      return integrations.report(service, actorFrom(request), days);
    });

    admin.post("/search_console/check-website", { config: { rateLimit: { max: 8, timeWindow: "1 minute" } } }, async () => checkWebsiteVerification(() => integrations.siteConfig()));
    admin.delete("/:service/website-settings", async (request) => {
      await restoreOAuthSettings(serviceFrom(request), actorFrom(request));
      return { ok: true };
    });

    admin.get("/recaptcha", readRecaptcha);

    admin.put("/recaptcha", async (request) => {
      const parsed = recaptchaUpdate.safeParse(request.body);
      if (!parsed.success) throw new GoogleError("invalid_settings", 400, "Enter a valid site key, select the protected forms, and set a minimum score between 0.1 and 1.");
      const { secret, ...settings } = parsed.data;
      await writeRecaptcha(settings, actorFrom(request), secret, collectSecurityDevice(request));
      return { ok: true, ...await readRecaptcha() };
    });

    admin.post("/:service/connect", { config: { rateLimit: { max: 12, timeWindow: "1 minute" } } }, async (request, reply) => {
      const state = await integrations.start(serviceFrom(request), actorFrom(request));
      reply.setCookie(cookieName, state, { ...cookieOptions, maxAge: 600 });
      return { continueTo: `${prefix}/oauth/authorize` };
    });

    admin.get("/oauth/authorize", async (request, reply) => {
      const state = request.cookies[cookieName];
      const service = state && stateFormat.test(state) ? await integrations.pending(state, actorFrom(request)) : undefined;
      if (!service || !state || !googleEnabled[service]) return reply.code(409).send({ error: "Start a new Google connection from the admin panel." });
      return reply.redirect(authorizeUrl(service, state), 303);
    });

    admin.get("/oauth/callback", { logLevel: "silent" }, async (request, reply) => {
      const params = callbackSchema.safeParse(request.query);
      const cookie = request.cookies[cookieName];
      const target = new URL("/admin/google-integrations", env.NEXT_PUBLIC_SITE_URL);
      if (!params.success || !cookie || !stateFormat.test(cookie) || !timingSafeEqual(Buffer.from(cookie), Buffer.from(params.data.state))) {
        target.searchParams.set("google", "expired");
        return reply.redirect(target.toString(), 303);
      }
      reply.clearCookie(cookieName, cookieOptions);
      const outcome = await integrations.finish(params.data.state, actorFrom(request), params.data.error ? undefined : params.data.code);
      target.searchParams.set("google", outcome.result);
      if (outcome.service) target.searchParams.set("service", outcome.service);
      return reply.redirect(target.toString(), 303);
    });

    admin.post("/:service/disconnect", async (request) => {
      await integrations.disconnect(serviceFrom(request), actorFrom(request));
      return { ok: true };
    });

    admin.post("/:service/resources", async (request) => {
      const parsed = z.object({ parent: z.string().max(64).optional() }).strict().safeParse(request.body ?? {});
      if (!parsed.success) throw new GoogleError("invalid_resource", 400, "Select a valid Google resource.");
      return { items: await integrations.resources(serviceFrom(request), actorFrom(request), parsed.data.parent) };
    });

    admin.put("/:service/settings", async (request) => {
      const service = serviceFrom(request);
      if ((request.body as { mode?: unknown } | null)?.mode === "website") {
        const parsed = websiteSettings.safeParse(request.body);
        if (!parsed.success || parsed.data.service !== service) {
          const description = parsed.success ? "Choose the matching integration." : parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join(" ");
          throw new GoogleError("invalid_settings", 400, description);
        }
        const updatedAt = await saveWebsiteSettings(parsed.data, actorFrom(request));
        return { ok: true, updatedAt };
      }
      const parsed = googleSettings.safeParse(request.body);
      if (!parsed.success || parsed.data.service !== service) {
        const fields = parsed.success ? "service" : [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))].filter(Boolean).join(", ");
        throw new GoogleError("invalid_settings", 400, fields ? `Check these integration fields: ${fields}.` : "Check the integration settings.");
      }
      await integrations.configure(parsed.data, actorFrom(request));
      return { ok: true };
    });

    admin.post("/:service/disable", async (request) => {
      await integrations.disable(serviceFrom(request), actorFrom(request));
      return { ok: true };
    });

    admin.post("/:service/sync", async (request) => {
      await integrations.verify(serviceFrom(request), actorFrom(request));
      return { ok: true };
    });
  }, { prefix });
}
