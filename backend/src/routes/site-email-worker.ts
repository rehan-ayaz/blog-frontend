import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { query } from "../db/pool.js";
import { authenticate, requireRole } from "../plugins/auth.js";
import { drainNewsletterCampaigns } from "../utils/newsletter-campaigns.js";
import { drainSiteEmail, emailOutboxInstalled, recentSiteEmailDelivery } from "../utils/site-email-outbox.js";

function authorized(request: FastifyRequest): boolean {
  const secret = process.env.SITE_EMAIL_WORKER_SECRET || process.env.CRON_SECRET;
  if (!secret || secret.length < 32) return false;
  const actual = request.headers.authorization ?? "";
  if (!actual.startsWith("Bearer ") || actual.length > 4096) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(actual.slice(7)), digest(secret));
}

export async function siteEmailWorkerRoutes(app: FastifyInstance) {
  app.route({
    method:["GET","POST"], url:"/api/internal/site-email/drain", exposeHeadRoute:false,
    async handler(request, reply) {
      reply.header("Cache-Control","private, no-store");
      if (!authorized(request)) return reply.code(401).send({ error:"Unauthorized" });
      try {
        if (!await emailOutboxInstalled()) return reply.code(503).send({ error:"Email queue is unavailable." });
        const result = await drainSiteEmail();
        const newsletter=await drainNewsletterCampaigns(undefined,{},1);return reply.send({ ok:true, counts:result,newsletter });
      } catch {
        request.log.warn("Site email worker could not finish this run");
        return reply.code(503).send({ error:"Email queue is temporarily unavailable." });
      }
    }
  });
  app.get("/api/admin/settings/smtp/delivery", { preHandler:[authenticate,requireRole(["admin"])] }, async (request,reply) => {
    reply.header("Cache-Control","private, no-store");
    try {
      const active = await query("SELECT 1 FROM users WHERE id=$1 AND status='active' AND role = 'admin'",
        [request.authUser?.sub]);
      if (!active.rowCount) return reply.code(403).send({ error:"Only active administrators can view email delivery." });
      const installed = await emailOutboxInstalled();
      return reply.send({ installed, items: installed ? await recentSiteEmailDelivery() : [] });
    } catch {
      request.log.warn("Site email history is unavailable");
      return reply.code(503).send({ error:"Email delivery history is temporarily unavailable." });
    }
  });
}
