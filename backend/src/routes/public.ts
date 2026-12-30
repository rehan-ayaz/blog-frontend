import { sharedVitals } from "./performance.js";
import { parseVital } from "../vitals-metrics.js";
import { randomBytes } from "node:crypto";
import { newsletterOrigin, newsletterUnsubscribeRoute, newsletterUnsubscribePage, subscriptionToken, unsubscribeFromNewsletter } from "../utils/newsletter-campaigns.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { cache } from "../cache/redis.js";
import { matchesContentEtag, postListRevision, publicContentCacheVersion } from "../cache/public-content-version.js";
import { readReaderSettings } from "../article-reader.js";
import { readSchemaSettings, publicContentSchemaFields } from "../seo-schema.js";
import { query } from "../db/pool.js";
import { footerConfigSchema, manualInstagramItems } from "../site-config.js";
import { recaptchaTokenInput, type Recaptcha } from "../google/recaptcha.js";

import {
  confirmNewsletterSubscription, newsletterConfirmationOrigin, newsletterConfirmationPage,
  newsletterConfirmationRequestMessage, newsletterConfirmRoute, newsletterDeliveryReady, newsletterToken, requestNewsletterConfirmation
} from "../utils/newsletter-confirmation.js";

const ContactSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email(),
  subject: z.string().min(2).max(255),
  message: z.string().min(5).max(5000),
  captchaToken: recaptchaTokenInput
});

const NewsletterSchema = z.object({
  email: z.string().email().max(254),
  group_name: z.string().max(100).default("General"),
  captchaToken: recaptchaTokenInput
});

export async function publicRoutes(app: FastifyInstance, { recaptcha }: { recaptcha: Recaptcha }): Promise<void> {
  app.get("/api/health", async (_req, reply) => {
    let dbOk = false;
    try {
      await query("SELECT 1");
      dbOk = true;
    } catch {
      dbOk = false;
    }
    return reply.send({
      status: dbOk ? "ok" : "degraded",
      db: dbOk,
      redis: cache.isRedisConnected(),
      cacheVersion: await cache.getVersion()
    });
  });

  app.get("/api/manifest", async (req, reply) => {
    const version = await cache.getVersion();
    const revision = postListRevision(await publicContentCacheVersion(version, query<{ revision: string }>), await cache.getPostVersion());
    const etag = `W/"${revision}"`;
    reply.header("Cache-Control", "no-cache").header("ETag", etag);
    if (matchesContentEtag(req.headers["if-none-match"], etag)) return reply.code(304).send();
    return reply.send({ version, revision, timestamp: new Date().toISOString() });
  });

  app.get("/api/settings/public", async (_req, reply) => {
    const res = await query<{ key: string; value: unknown; is_encrypted: boolean }>(
      "SELECT key, value, is_encrypted FROM settings WHERE is_encrypted = FALSE AND key NOT IN ('footer_instagram_connection','form_email_template') AND (key NOT LIKE 'listing_seo:%' OR key IN ('listing_seo:homepage:0','listing_seo:blog:0'))"
    );
    const out: Record<string, unknown> = {};
    for (const row of res.rows) {
      out[row.key] = row.key === "article_reader" ? readReaderSettings(row.value)
        : row.key === "schema_config" ? readSchemaSettings(row.value) : row.value;
    }
    const footer = footerConfigSchema.safeParse(out.footer_config);
    if (footer.success) out.footer_config = { ...footer.data, instagram_items: manualInstagramItems(footer.data.instagram_items) };
    else if (out.footer_config && typeof out.footer_config === "object" && !Array.isArray(out.footer_config)) {
      const {instagram_count, instagram_post_links, ...legacyFooter} = out.footer_config as Record<string,unknown>;
      out.footer_config = { ...legacyFooter, instagram_items: manualInstagramItems(legacyFooter.instagram_items) };
    }
    reply.header("Cache-Control", "no-store");
    return reply.send({ settings: out });
  });

  app.get("/api/pages/:slug", async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const res = await query(
      `WITH RECURSIVE current_page AS (
         SELECT * FROM pages WHERE slug = $1 AND status = 'published' LIMIT 1
       ), ancestors AS (
         SELECT p.id, p.title, p.slug, p.parent_id, ARRAY[c.id, p.id] AS visited, 1 AS depth
         FROM current_page c JOIN pages p ON p.id = c.parent_id WHERE p.status = 'published'
         UNION ALL
         SELECT p.id, p.title, p.slug, p.parent_id, a.visited || p.id, a.depth + 1
         FROM ancestors a JOIN pages p ON p.id = a.parent_id
         WHERE p.status = 'published' AND NOT p.id = ANY(a.visited)
       )
       SELECT id, title, slug, content_html, featured_image, template, status,
              (SELECT m.alt_text FROM media m WHERE m.url = current_page.featured_image ORDER BY m.id DESC LIMIT 1) AS featured_image_alt,
              meta_title, meta_description, focus_keyword, secondary_keywords,
              robots_meta, og_title, og_description, og_image, updated_at, schema_type, custom_schema_json, faqs, seo_options,
              COALESCE((SELECT json_agg(json_build_object('title', title, 'slug', slug) ORDER BY depth DESC) FROM ancestors), '[]'::json) AS ancestors
       FROM current_page`,
      [slug]
    );
    if (!res.rows[0]) return reply.code(404).send({ error: "Page not found" });
    reply.header("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
    return reply.send({ page: { ...res.rows[0], ...publicContentSchemaFields(res.rows[0], "page") } });
  });

  app.get("/api/authors/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const authorId = Number(id);
    if (!Number.isInteger(authorId) || authorId <= 0) return reply.code(400).send({ error: "Invalid author ID" });
    const [authorRes, postsRes] = await Promise.all([
      query("SELECT id, name, role, avatar_url, bio, (SELECT value FROM settings WHERE key='listing_seo:author:'||users.id) AS seo_controls FROM users WHERE id = $1 AND status = 'active' LIMIT 1", [authorId]),
      query(
        `SELECT p.id, p.title, p.slug, p.excerpt, p.featured_image, p.reading_time, p.published_at,
                c.name AS category_name, c.slug AS category_slug,
                u.name AS author_name, u.avatar_url AS author_avatar
         FROM posts p
         LEFT JOIN categories c ON p.category_id = c.id
         LEFT JOIN users u ON p.author_id = u.id
         WHERE p.author_id = $1 AND p.status = 'published'
         ORDER BY p.published_at DESC NULLS LAST, p.id DESC`,
        [authorId]
      )
    ]);
    if (!authorRes.rows[0]) return reply.code(404).send({ error: "Author not found" });
    return reply.send({ author: authorRes.rows[0], posts: postsRes.rows });
  });

  app.post(
    "/api/contact",
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const parsed = ContactSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid contact form input", details: parsed.error.flatten() });
      }
      const d = parsed.data;
      if (!await recaptcha.allow(reply, "contact", d.captchaToken)) return;
      await query(
        `INSERT INTO contact_messages (name, email, subject, message) VALUES ($1, $2, $3, $4)`,
        [d.name, d.email, d.subject, d.message]
      );
      return reply.code(201).send({ ok: true, message: "Your message has been sent." });
    }
  );

  app.post(
    "/api/newsletter/subscribe",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const parsed = NewsletterSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Valid email is required" });
      }
      if (!await recaptcha.allow(reply, "newsletter", parsed.data.captchaToken)) return;
      if (process.env.CONTENTFLOW_NEWSLETTER_DOUBLE_OPT_IN === "true") {
        reply.header("Cache-Control","no-store");
        try {
          const origin = newsletterConfirmationOrigin();
          if (!origin || !await newsletterDeliveryReady())
            return reply.code(503).send({error:"Newsletter signup is temporarily unavailable."});
          await requestNewsletterConfirmation(origin,{email:parsed.data.email,groupName:parsed.data.group_name});
          return reply.code(202).send({ok:true,message:newsletterConfirmationRequestMessage});
        } catch {
          return reply.code(503).send({error:"Newsletter signup is temporarily unavailable."});
        }
      }
      await query(
        `INSERT INTO subscribers (email, group_name, status, newsletter_consent_at)
         VALUES ($1, $2, 'active', now())
         ON CONFLICT (email) DO UPDATE SET newsletter_consent_at=COALESCE(subscribers.newsletter_consent_at,now()) WHERE subscribers.status='active'`,
        [parsed.data.email.toLowerCase(), parsed.data.group_name]
      );
      return reply.code(201).send({ ok: true, message: "Subscribed successfully." });
    }
  );

  app.get(newsletterConfirmRoute, async (_req,reply) => {
    reply.header("Cache-Control","no-store").header("Referrer-Policy","no-referrer").header("X-Robots-Tag","noindex, nofollow");
    if (!newsletterConfirmationOrigin()) return reply.code(404).send({error:"Page not found."});
    const nonce = randomBytes(18).toString("base64");
    return reply.header("Content-Security-Policy",
      `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'`)
      .type("text/html; charset=utf-8").send(newsletterConfirmationPage(nonce));
  });

  app.post(newsletterConfirmRoute,{config:{rateLimit:{max:10,timeWindow:"1 minute"}}},async (req,reply) => {
    reply.header("Cache-Control","no-store").header("Referrer-Policy","no-referrer");
    const origin = newsletterConfirmationOrigin();
    if (!origin) return reply.code(404).send({error:"Page not found."});
    if (req.headers.origin !== origin) return reply.code(403).send({error:"Open the confirmation link on this site."});
    const parsed = z.object({token:z.string().regex(newsletterToken)}).strict().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({error:"Invalid confirmation link."});
    try {
      if (!await confirmNewsletterSubscription(parsed.data.token))
        return reply.code(410).send({error:"This confirmation link is invalid, expired, or already used."});
      return reply.send({ok:true});
    } catch {
      return reply.code(503).send({error:"Newsletter confirmation is temporarily unavailable."});
    }
  });

  app.get(newsletterUnsubscribeRoute,async(_req,reply)=>{
    const nonce=randomBytes(18).toString("base64");
    return reply.header("Cache-Control","no-store").header("Referrer-Policy","no-referrer").header("X-Robots-Tag","noindex, nofollow")
      .header("Content-Security-Policy",`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'`)
      .type("text/html; charset=utf-8").send(newsletterUnsubscribePage(nonce));
  });
  app.post(newsletterUnsubscribeRoute,{config:{rateLimit:{max:10,timeWindow:"1 minute"}}},async(req,reply)=>{
    reply.header("Cache-Control","no-store").header("Referrer-Policy","no-referrer");
    const parsed=z.strictObject({token:z.string().regex(subscriptionToken)}).safeParse(req.body);
    if(!parsed.success||req.headers.origin!==newsletterOrigin())return reply.code(400).send({error:"Invalid unsubscribe request."});
    if(!await unsubscribeFromNewsletter(parsed.data.token))return reply.code(404).send({error:"Invalid unsubscribe link."});
    return reply.send({ok:true});
  });

  app.post("/api/vitals", {bodyLimit:256, config:{rateLimit:{max:120,timeWindow:"1 minute"}}},async(req,reply)=>{
    reply.header("Cache-Control","no-store");
    const sample=parseVital(req.body);if(!sample)return reply.code(400).send();
    const result=await sharedVitals.record(sample);
    return reply.code(result==="accepted"?202:result==="limited"?429:503).send();
  });
}
