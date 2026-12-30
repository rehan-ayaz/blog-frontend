import { registerPerformanceMonitor } from "./performance.js";
import { performanceRoutes } from "./routes/performance.js";
import { qaRoutes } from "./routes/qa.js";
import { adminSearchRoutes } from "./routes/admin-search.js";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify, { LogController, type FastifyInstance } from "fastify";
import { corsOriginList, env } from "./config/env.js";
import { cache } from "./cache/redis.js";
import { makeRateLimitStore } from "./cache/rate-limit-store.js";
import { registerAuthenticationRateLimits, rateLimitClientKey, recordSecurityRateLimitBlocked } from "./plugins/auth-rate-limits.js";
import { registerSecurityCoverage } from "./plugins/security-coverage.js";
import { registerRequestSecurity } from "./plugins/request-security.js";
import { adminRoutes } from "./routes/admin.js";
import { articleReaderRoutes } from "./routes/article-reader.js";
import { databaseOptimizerRoutes } from "./routes/database-optimizer.js";
import { backupRoutes } from "./routes/backup.js";
import { databaseMediaRoutes } from "./routes/database-media.js";
import { cloudinaryRoutes } from "./routes/cloudinary.js";
import { auditRecordsRoutes } from "./routes/audit-records.js";
import { avatarRoutes } from "./routes/avatars.js";
import { authRoutes } from "./routes/auth.js";
import { categoriesRoutes } from "./routes/categories.js";
import { commentsRoutes } from "./routes/comments.js";
import { postsRoutes } from "./routes/posts.js";
import { wordpressImportRoutes } from "./routes/wordpress-import.js";
import { publicRoutes } from "./routes/public.js";
import { seoRoutes } from "./routes/seo.js";
import { codeManagerRoutes } from "./routes/code-manager.js";
import { googleRoutes } from "./routes/google.js";
import { menusRoutes } from "./routes/menus.js";
import { formsRoutes } from "./routes/forms.js";
import { resendDeliveryRoutes } from "./routes/resend-delivery.js";
import { emailProviderRoutes } from "./routes/email-providers.js";
import { siteEmailWorkerRoutes } from "./routes/site-email-worker.js";
import { emailOAuthRoutes } from "./routes/email-oauth.js";
import { smtpRoutes } from "./routes/smtp.js";
import { cmsApiAdminRoutes } from "./routes/cms-api-admin.js";
import { cmsApiExternalRoutes } from "./routes/cms-api-external.js";
import { makeCmsApiBridge } from "./utils/cms-api-bridge.js";
import type { GoogleClient } from "./google/client.js";
import { Recaptcha } from "./google/recaptcha.js";
import { scanUpload, type UploadScanner } from "./utils/upload-security.js";

export async function buildApp(googleClient?: GoogleClient, recaptcha = new Recaptcha(), uploadScanner: UploadScanner = scanUpload): Promise<FastifyInstance> {
  const app = Fastify({
    bodyLimit: 1024 * 1024,
    requestTimeout: 30_000,
    logController: new LogController({ disableRequestLogging: (request) => request.url.startsWith("/api/admin/google/") || request.url.startsWith("/api/v1/") ||
      request.url.startsWith("/api/admin/api-keys") || request.url.startsWith("/api/admin/settings/smtp/oauth/") ||
      request.url.startsWith("/api/admin/footer/instagram/callback") || request.url.startsWith("/api/admin/settings/cloudinary") }),
    logger: env.NODE_ENV === "test" ? false : {
      redact: ["req.headers.authorization", "req.headers.cookie", "res.headers['set-cookie']", "req.body", "req.query"],
      serializers: { req: (request) => ({ method: request.method, url: request.url?.split("?")[0] }) }
    }
  });

  const httpSnapshot=registerPerformanceMonitor(app);
  registerRequestSecurity(app, [...corsOriginList, new URL(env.NEXT_PUBLIC_SITE_URL).origin]);
  await app.register(helmet, {
    contentSecurityPolicy: false // Handled on Next.js frontend / reverse proxy
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin || corsOriginList.includes(origin)) {
        cb(null, true);
      } else {
        cb(null, false);
      }
    },
    credentials: true,
    exposedHeaders: ["ETag", "X-Content-Revision"]
  });

  await app.register(cookie, {
    secret: env.COOKIE_SECRET
  });

  await app.register(rateLimit, {
    max: 120,
    timeWindow: "1 minute",
    store: makeRateLimitStore(cache),
    // Do not enable trustProxy universally; use the actual socket address for local/direct requests.
    keyGenerator: (req) => rateLimitClientKey(req)
  });

  registerAuthenticationRateLimits(app, cache, {
    requireShared: env.NODE_ENV === "production",
    signingSecret: env.JWT_ACCESS_SECRET,
    recordBlocked: recordSecurityRateLimitBlocked
  });
  // Public mutations must have cross-instance abuse limits in production.
  const SharedWriteStore = makeRateLimitStore(cache,"public-write-",env.NODE_ENV === "production");
  const sharedWrites = new SharedWriteStore({});
  app.addHook("onRequest",async (req,reply) => {
    if (env.NODE_ENV !== "production" || !["POST","PATCH","PUT"].includes(req.method)) return;
    const route = req.routeOptions.url ?? "";
    if (!/^\/api\/(?:forms\/[^/]+\/(?:submit|upload(?:\/.*)?)|contact(?:\/.*)?|newsletter(?:\/.*)?|comments(?:\/.*)?)$/.test(route)) return;
    const key = rateLimitClientKey(req) + ":" + route;
    try {
      const count = await sharedWrites.consume(key,60_000,route.includes("upload") ? 80 : 20);
      if (count.current > (route.includes("upload") ? 80 : 20)) return reply.header("Retry-After",String(Math.ceil(count.ttl/1000))).code(429).send({error:"Too many requests. Try again shortly."});
    } catch { return reply.code(503).send({error:"Security rate limiting is temporarily unavailable."}); }
  });
  registerSecurityCoverage(app);

  const cmsApiBridge = makeCmsApiBridge();
  app.addHook("onRoute", cmsApiBridge.capture);
  await app.register(publicRoutes, { recaptcha });
  await app.register(authRoutes, { recaptcha });
  await app.register(postsRoutes);
  await app.register(wordpressImportRoutes);
  await app.register(categoriesRoutes);
  await app.register(commentsRoutes, { recaptcha });
  await app.register(adminRoutes, {scanner:uploadScanner});
  await app.register(adminSearchRoutes);
  await app.register(articleReaderRoutes);
  await app.register(databaseOptimizerRoutes);
  await app.register(backupRoutes);
  await app.register(databaseMediaRoutes, {scanner:uploadScanner});
  await app.register(cloudinaryRoutes, {scanner:uploadScanner});
  await app.register(auditRecordsRoutes);
  await app.register(avatarRoutes);
  await app.register(seoRoutes);
  await app.register(codeManagerRoutes);
  await app.register(menusRoutes);
  await app.register(formsRoutes, { recaptcha, scanner: uploadScanner });
  await app.register(smtpRoutes);
  await app.register(emailProviderRoutes);
  await app.register(emailOAuthRoutes);
  await app.register(siteEmailWorkerRoutes);
  await app.register(resendDeliveryRoutes);
  await app.register(cmsApiAdminRoutes);
  await app.register(cmsApiExternalRoutes, { bridge: cmsApiBridge, scanner: uploadScanner });
  await app.register(googleRoutes, { client: googleClient });
  await app.register(qaRoutes);
  await app.register(performanceRoutes,{httpSnapshot});

  return app;
}


// Vercel deployment adapter; local development uses src/server.ts.
import type { IncomingMessage, ServerResponse, Server } from "node:http";
let serverlessServer: Promise<Server> | undefined;
export default async function handler(request: IncomingMessage, response: ServerResponse): Promise<void> {
  serverlessServer ??= buildApp().then(async (app) => { await app.ready(); return app.server; });
  const server = await serverlessServer;
  server.emit("request", request, response);
}
