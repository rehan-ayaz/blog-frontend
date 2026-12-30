import type { FastifyInstance } from "fastify";
import { z } from "zod";
import sanitizeHtml from "sanitize-html";
import { env } from "../config/env.js";
import { cache } from "../cache/redis.js";
import { query } from "../db/pool.js";
import { authenticate } from "../plugins/auth.js";
import { safeSiteHref } from "../site-config.js";
import { customSchemaProblem, readSchemaSettings, schemaSettingsInput } from "../seo-schema.js";
import { invalidateNextCache } from "../utils/revalidate.js";
import { recordSchemaRejection } from "../utils/schema-audit.js";
import { readSeoEditorOptions, type SeoEditorOptions } from "../seo-editor-options.js";
import { isSelfCanonical } from "../seo-url-policy.js";
import { googlebotCrawlAllowed } from "../seo-robots-policy.js";
import { probeSocialImage } from "../utils/social-image-probe.js";
import { listingSeoInput, listingSeoKinds, listingSeoKey, listingSeoProblem, readListingSeo, type ListingSeoKind } from "../seo-listing.js";

const RedirectSchema = z.strictObject({
  old_path: z.string().min(1).max(500),
  new_path: z.string().min(1).max(500),
  status_code: z.union([z.literal(301), z.literal(302)]).default(301),
  is_active: z.boolean().default(true)
});

const RobotsSchema = z.strictObject({
  content: z.string().max(20000)
});

const TrackSchema = z.strictObject({
  path: z.string().min(1).max(500),
  post_id: z.number().int().positive().nullable().optional(),
  category_slug: z.string().max(120).optional(),
  referrer: z.string().max(500).optional(),
  device_type: z.enum(["desktop", "mobile", "tablet"]).default("desktop"),
  session_id: z.string().max(80).optional()
});

function normalizePath(p: string): string {
  const trimmed = p.trim();
  if (!trimmed) return "/";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

const siteOrigin = new URL(env.NEXT_PUBLIC_SITE_URL).origin;

async function contentRedirect(path: string) {
  const match = /^\/(blog\/)?([a-z0-9-]+)$/i.exec(path);
  if (!match) return;
  const table = match[1] ? "posts" : "pages";
  const result = await query<{ seo_options: SeoEditorOptions }>(
    `SELECT seo_options FROM ${table} WHERE slug = $1 AND status = 'published'`, [match[2]],
  );
  return readSeoEditorOptions(result.rows[0]?.seo_options).redirect ?? undefined;
}

async function contentRedirectLoops(source: string, destination: string): Promise<boolean> {
  const visited = new Set([canonicalPath(source)]);
  let target = localLinkPath(destination, source);
  for (let depth = 0; target && depth < 10; depth++) {
    if (visited.has(target)) return true;
    visited.add(target);
    const configured = await query<{ new_path: string }>(
      "SELECT new_path FROM redirects WHERE old_path = $1 AND is_active = TRUE", [target],
    );
    const next = configured.rows[0]?.new_path ?? (await contentRedirect(target))?.destination;
    target = next ? localLinkPath(next, target) : undefined;
  }
  return !!target;
}

function canonicalMatchesPath(value: string, path: string) {
  return isSelfCanonical(value, new URL(path, siteOrigin), siteOrigin);
}

function canonicalPath(path: string): string {
  try { return decodeURI(path).replace(/\/$/, "") || "/"; } catch { return path.replace(/\/$/, "") || "/"; }
}

function localLinkPath(href: string, source: string): string | undefined {
  if (!href.trim() || href.trim().startsWith("#")) return;
  try {
    const url = new URL(href, new URL(source, siteOrigin));
    return url.origin === siteOrigin ? canonicalPath(url.pathname) : undefined;
  } catch {
    return undefined;
  }
}

function htmlLinkTargets(source: string): string[] {
  const hrefs: string[] = [];
  sanitizeHtml(source, {
    allowedTags: ["a"],
    allowedAttributes: { a: ["href"] },
    transformTags: { a: (tagName, attribs) => {
      if (attribs.href) hrefs.push(attribs.href);
      return { tagName, attribs };
    } }
  });
  return hrefs;
}

function redirectPaths(rawFrom: string, rawTo: string): { from: string; to: string } | undefined {
  const rawPath = normalizePath(rawFrom).replace(/\/$/, "") || "/";
  const to = safeSiteHref(rawTo.trim().match(/^https?:\/\//i) ? rawTo.trim() : normalizePath(rawTo));
  if (!/^\/(?!\/)[^?#\\\s]*$/.test(rawPath) || !to ||
      localLinkPath(to, rawPath) === canonicalPath(rawPath)) return;
  return { from: rawPath, to };
}

function redirectEndsAtValidPath(start: string, redirects: Map<string, string>, valid: Set<string>): boolean {
  const visited = new Set<string>();
  let path = start;
  while (!visited.has(path)) {
    if (valid.has(path)) return true;
    visited.add(path);
    const target = redirects.get(path);
    if (!target) return false;
    const local = localLinkPath(target, path);
    if (!local) return /^https?:\/\//i.test(target); // Do not fetch external sites here.
    path = local;
  }
  return false;
}

async function createsRedirectLoop(source: string, target: string): Promise<boolean> {
  const start = canonicalPath(source);
  let path = localLinkPath(target, source);
  if (!path) return false;
  const rows = (await query<{ old_path: string; new_path: string }>(
    "SELECT old_path, new_path FROM redirects WHERE is_active = TRUE"
  )).rows;
  const redirects = new Map(rows.map((row) => [canonicalPath(row.old_path), row.new_path]));
  const visited = new Set([start]);
  while (path) {
    if (visited.has(path)) return true;
    visited.add(path);
    const next = redirects.get(path);
    path = next ? localLinkPath(next, path) : undefined;
  }
  return false;
}

export async function seoRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/admin/seo/social-image-check", { preHandler: [authenticate], config: { rateLimit: { max: 8, timeWindow: "1 minute" } } }, async (req, reply) => {
    const input = z.object({ urls: z.array(z.string().trim().min(1).max(500)).min(1).max(2) }).safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: "Choose one or two social image URLs." });
    const results = await Promise.all([...new Set(input.data.urls)].map(async url => ({ url, ...await probeSocialImage(url, env.NEXT_PUBLIC_SITE_URL) })));
    return reply.send({ results });
  });

  // Listing SEO uses existing settings storage with stable entity IDs; no schema migration or duplicate base metadata.
  const listingParams = z.strictObject({kind:z.enum(listingSeoKinds),id:z.string().regex(/^\d{1,10}$/).transform(Number).pipe(z.number().int().min(0).max(2147483647))});
  async function listingExists(kind:ListingSeoKind,id:number){
    if(kind==="homepage"||kind==="blog")return id===0;
    if(id===0)return false;
    const table={category:"categories",tag:"tags",author:"users",form:"forms"}[kind];
    return !!(await query("SELECT id FROM "+table+" WHERE id=$1",[id])).rows[0];
  }
  app.get("/api/admin/seo/listing/:kind/:id",{preHandler:[authenticate]},async(req,reply)=>{
    const p=listingParams.safeParse(req.params);
    if(!p.success)return reply.code(400).send({error:"Invalid listing"});
    if(p.data.kind==="author"&&req.authUser?.role!=="admin")return reply.code(403).send({error:"Only administrators can edit author SEO."});
    if(!await listingExists(p.data.kind,p.data.id))return reply.code(404).send({error:"Listing not found"});
    const row=await query<{value:unknown}>("SELECT value FROM settings WHERE key=$1",[listingSeoKey(p.data.kind,p.data.id)]);
    return reply.send({controls:readListingSeo(row.rows[0]?.value)});
  });
  app.put("/api/admin/seo/listing/:kind/:id",{preHandler:[authenticate]},async(req,reply)=>{
    const p=listingParams.safeParse(req.params), body=listingSeoInput.safeParse(req.body);
    if(!p.success||!body.success)return reply.code(400).send({error:"Invalid listing SEO settings"});
    if(p.data.kind==="author"&&req.authUser?.role!=="admin")return reply.code(403).send({error:"Only administrators can edit author SEO."});
    const issue=listingSeoProblem(p.data.kind,body.data);
    if(issue)return reply.code(400).send({error:issue});
    if(!await listingExists(p.data.kind,p.data.id))return reply.code(404).send({error:"Listing not found"});
    await query("INSERT INTO settings(key,value,is_encrypted) VALUES ($1,$2::jsonb,FALSE) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()",[listingSeoKey(p.data.kind,p.data.id),JSON.stringify(body.data)]);
    await cache.bumpVersion();
    await invalidateNextCache({scope:"global"});
    return reply.send({controls:body.data});
  });
  // Public: Sitemap data (excludes noindex posts and pages)
  app.get("/api/public/sitemap-data", async (_req, reply) => {
    const globalIndex = await query<{ key: string; value: unknown }>("SELECT key,value FROM settings WHERE key IN ('seo_robots_index','robots_txt')");
    const settings = Object.fromEntries(globalIndex.rows.map(r => [r.key,r.value]));
    const allowIndex = settings.seo_robots_index !== false;
    const robotsTxt = typeof settings.robots_txt === "string" ? settings.robots_txt : undefined;
    const crawlAllowed = (path:string) => googlebotCrawlAllowed(robotsTxt,path);
    if (!allowIndex) return reply.send({ allowIndex: false, homepage: false, blog: false, posts: [], pages: [], categories: [], tags: [], authors: [] });
    const [postsRes, pagesRes, catsRes, tagsRes, authorsRes, redirectRes, staticSeo] = await Promise.all([
      query(
        `SELECT slug, title, featured_image, updated_at, published_at, canonical_url, seo_options
         FROM posts
         WHERE status = 'published'
           AND COALESCE(robots_meta, 'index,follow') NOT ILIKE '%noindex%'
           AND NOT ('none' = ANY(regexp_split_to_array(lower(COALESCE(robots_meta, '')), '\\s*,\\s*')))
         ORDER BY published_at DESC NULLS LAST`
      ),
      query(
        `SELECT slug, title, featured_image, updated_at, seo_options
         FROM pages
         WHERE status = 'published'
           AND COALESCE(robots_meta, 'index,follow') NOT ILIKE '%noindex%'
           AND NOT ('none' = ANY(regexp_split_to_array(lower(COALESCE(robots_meta, '')), '\\s*,\\s*')))
         ORDER BY updated_at DESC`
      ),
      query(`SELECT slug, name, image_url,(SELECT value FROM settings WHERE key='listing_seo:category:'||categories.id) AS seo_controls FROM categories WHERE EXISTS (SELECT 1 FROM posts p WHERE p.category_id=categories.id AND p.status='published') ORDER BY name ASC`),
      query(`SELECT slug, name,(SELECT value FROM settings WHERE key='listing_seo:tag:'||tags.id) AS seo_controls FROM tags WHERE EXISTS (SELECT 1 FROM post_tags pt JOIN posts p ON p.id=pt.post_id WHERE pt.tag_id=tags.id AND p.status='published') ORDER BY name ASC`),
      query(`SELECT u.id, MAX(p.updated_at) AS updated_at,(SELECT value FROM settings WHERE key='listing_seo:author:'||u.id) AS seo_controls FROM users u JOIN posts p ON p.author_id=u.id
             WHERE u.status='active' AND p.status='published' AND COALESCE(p.robots_meta, 'index,follow') NOT ILIKE '%noindex%'
               AND NOT ('none' = ANY(regexp_split_to_array(lower(COALESCE(p.robots_meta, '')), '\\s*,\\s*')))
             GROUP BY u.id ORDER BY u.id`),
      query<{ old_path: string }>("SELECT old_path FROM redirects WHERE is_active = TRUE"),
      query<{key:string;value:unknown}>("SELECT key,value FROM settings WHERE key IN ('listing_seo:homepage:0','listing_seo:blog:0')"),
    ]);
    const redirects = new Set(redirectRes.rows.map(row => canonicalPath(row.old_path)));
    const staticOptions=Object.fromEntries(staticSeo.rows.map(r=>[r.key,r.value]));
    const listingEligible=(path:string,raw:unknown)=>{
      const seo=readListingSeo(raw);
      return crawlAllowed(path)&&!redirects.has(path)&&!seo.robotsMeta?.startsWith("noindex")&&canonicalMatchesPath(seo.canonicalUrl||"",path);
    };
    return reply.send({
      allowIndex: true,
      homepage: listingEligible("/",staticOptions["listing_seo:homepage:0"]),
      blog: listingEligible("/blog",staticOptions["listing_seo:blog:0"]),
      posts: postsRes.rows.flatMap(({ canonical_url, seo_options, ...row }) => {
        const path = `/blog/${row.slug}`;
        return readSeoEditorOptions(seo_options).redirect || !crawlAllowed(path) || redirects.has(path) || !canonicalMatchesPath(canonical_url || "", path) ? [] : [row];
      }),
      pages: pagesRes.rows.flatMap(({ seo_options, ...row }) => {
        const path = `/${row.slug}`;
        const options = readSeoEditorOptions(seo_options);
        return options.redirect || !crawlAllowed(path) || redirects.has(path) || !canonicalMatchesPath(options.canonicalUrl || "", path) ? [] : [row];
      }),
      categories: catsRes.rows.flatMap(({seo_controls,...row}) => listingEligible("/category/"+row.slug,seo_controls)?[row]:[]),
      tags: tagsRes.rows.flatMap(({seo_controls,...row}) => listingEligible("/tag/"+row.slug,seo_controls)?[row]:[]),
      authors: authorsRes.rows.flatMap(({seo_controls,...row}) => listingEligible("/author/"+row.id,seo_controls)?[row]:[])
    });
  });

  // Public: Robots.txt config
  app.get("/api/public/robots", async (_req, reply) => {
    const res = await query(
      `SELECT key, value FROM settings WHERE key IN ('robots_txt', 'seo_robots_index')`
    );
    const map = Object.fromEntries(res.rows.map((r) => [r.key, r.value]));
    const allowIndex = map.seo_robots_index !== false;
    const custom = typeof map.robots_txt === "string" ? map.robots_txt : "";
    return reply.send({ content: custom, allowIndex });
  });

  // Public: Match redirect
  app.get("/api/public/redirect", async (req, reply) => {
    const { path } = req.query as { path?: string };
    if (!path) return reply.send({ redirect: null });
    if (typeof path !== "string" || path.length > 500) return reply.send({ redirect: null });
    const normalized = normalizePath(path).replace(/\/$/, "") || "/";
    const res = await query(
      `UPDATE redirects
       SET hits = hits + 1
       WHERE old_path = $1 AND is_active = TRUE
       RETURNING old_path, new_path, status_code`,
      [normalized]
    );
    if (res.rows[0]) return reply.send({ redirect: res.rows[0] });
    const redirect = await contentRedirect(normalized);
    if (!redirect || (redirect.status < 400 && await contentRedirectLoops(normalized, redirect.destination))) {
      return reply.send({ redirect: null });
    }
    return reply.send({ redirect: { old_path: normalized, new_path: redirect.destination, status_code: redirect.status } });
  });

  // Public: Log 404 URL
  app.post(
    "/api/public/404-log",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const body = (req.body || {}) as { path?: string; referrer?: string };
      if (!body.path || typeof body.path !== "string") {
        return reply.code(400).send({ error: "path required" });
      }
      const p = normalizePath(body.path).slice(0, 500);
      if (p.startsWith("/_next") || p.startsWith("/api")) {
        return reply.send({ ok: true });
      }
      await query(
        `INSERT INTO not_found_logs (path, referrer, hits, last_seen_at)
         VALUES ($1, $2, 1, NOW())
         ON CONFLICT (path)
         DO UPDATE SET hits = not_found_logs.hits + 1, referrer = EXCLUDED.referrer, last_seen_at = NOW()`,
        [p, String(body.referrer || "").slice(0, 500)]
      );
      return reply.send({ ok: true });
    }
  );

  // Public: Track analytics pageview
  app.post(
    "/api/public/analytics/track",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const parsed = TrackSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid event" });
      const d = parsed.data;
      await query(
        `INSERT INTO analytics_events (path, post_id, category_slug, referrer, device_type, session_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          d.path.slice(0, 500),
          d.post_id ?? null,
          (d.category_slug || "").slice(0, 120),
          (d.referrer || "").slice(0, 500),
          d.device_type,
          (d.session_id || "").slice(0, 80)
        ]
      );
      return reply.send({ ok: true });
    }
  );

  // Admin: SEO audit of published public content and editorial drafts
  app.get("/api/admin/seo/audit", { preHandler: [authenticate] }, async (_req, reply) => {
    const [postsRes, pagesRes, failures, categoriesRes, tagsRes, authorsRes, formsRes] = await Promise.all([
      query(
        `SELECT p.id, p.title, p.slug, p.excerpt, p.content_html, p.featured_image, p.meta_title, p.meta_description,
                p.focus_keyword, p.secondary_keywords, p.canonical_url, p.robots_meta, p.og_title, p.og_description,
                p.og_image, p.twitter_card, p.schema_type, p.custom_schema_json, p.faqs, p.status, p.created_at, p.post_format, p.seo_options,
                p.published_at, p.updated_at, c.name AS category_name, c.slug AS category_slug,
                CASE WHEN u.status = 'active' THEN u.name END AS author_name,
                CASE WHEN u.status = 'active' THEN u.id END AS author_id,
                (SELECT m.alt_text FROM media m WHERE m.url = p.featured_image ORDER BY m.id DESC LIMIT 1) AS featured_image_alt
         FROM posts p
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN users u ON u.id = p.author_id
         ORDER BY p.updated_at DESC`
      ),
      query(
        `SELECT p.id, p.title, p.slug, p.content_html, p.featured_image, p.meta_title, p.meta_description,
                p.focus_keyword, p.secondary_keywords, p.robots_meta, p.og_title, p.og_description, p.og_image, p.status, p.template, p.schema_type, p.custom_schema_json, p.faqs, p.updated_at, p.parent_id, p.seo_options,
                (SELECT m.alt_text FROM media m WHERE m.url = p.featured_image ORDER BY m.id DESC LIMIT 1) AS featured_image_alt
         FROM pages p ORDER BY p.updated_at DESC`
      ),
      query(`SELECT entity_type, entity_id, created_at, details->>'message' AS message
             FROM audit_logs WHERE action='schema.validation_rejected'
             AND created_at > NOW() - INTERVAL '30 days' ORDER BY created_at DESC LIMIT 20`),
      query(`SELECT c.id, c.name, c.slug, c.description, c.meta_title, c.meta_description, c.image_url,
               (SELECT value FROM settings WHERE key='listing_seo:category:'||c.id) AS seo_controls, COUNT(p.id) FILTER (WHERE p.status = 'published')::int AS post_count
             FROM categories c LEFT JOIN posts p ON p.category_id=c.id GROUP BY c.id ORDER BY c.name`),
      query(`SELECT t.id, t.name, t.slug, t.description, t.meta_title, t.meta_description,
               (SELECT value FROM settings WHERE key='listing_seo:tag:'||t.id) AS seo_controls, COUNT(p.id) FILTER (WHERE p.status = 'published')::int AS post_count
             FROM tags t LEFT JOIN post_tags pt ON pt.tag_id=t.id LEFT JOIN posts p ON p.id=pt.post_id GROUP BY t.id ORDER BY t.name`),
      query(`SELECT u.id, u.name, u.bio, u.avatar_url, (SELECT value FROM settings WHERE key='listing_seo:author:'||u.id) AS seo_controls, COUNT(p.id)::int AS post_count
             FROM users u JOIN posts p ON p.author_id=u.id AND p.status='published'
             WHERE u.status='active' GROUP BY u.id ORDER BY u.name`),
      query(`SELECT id, name, slug, description, (SELECT value FROM settings WHERE key='listing_seo:form:'||forms.id) AS seo_controls FROM forms WHERE status='published' ORDER BY name`)
    ]);
    return reply.send({ posts: postsRes.rows, pages: pagesRes.rows, categories: categoriesRes.rows, tags: tagsRes.rows,
      authors: authorsRes.rows, forms: formsRes.rows, schema_failures: failures.rows });
  });

  // Admin: Schema Manager config
  app.get("/api/admin/seo/schema", { preHandler: [authenticate] }, async (_req, reply) => {
    const res = await query(`SELECT value FROM settings WHERE key = 'schema_config'`);
    return reply.send({ config: readSchemaSettings(res.rows[0]?.value) });
  });

  app.put("/api/admin/seo/schema", { preHandler: [authenticate] }, async (req, reply) => {
    const parsed = schemaSettingsInput.strict().safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "Invalid schema config", details: parsed.error.flatten() });
    }
    const schemaError = customSchemaProblem(parsed.data.custom_global_jsonld, "global");
    if (schemaError) {
      const old = await query("SELECT value FROM settings WHERE key='schema_config'");
      if (readSchemaSettings(old.rows[0]?.value).custom_global_jsonld !== parsed.data.custom_global_jsonld) {
        await recordSchemaRejection(req, "schema_global", "defaults", schemaError);
        return reply.code(400).send({ error: "Custom Global JSON-LD: " + schemaError });
      }
    }
    await query(
      `INSERT INTO settings (key, value) VALUES ('schema_config', $1::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [JSON.stringify(parsed.data)]
    );
    await cache.bumpVersion();
    await invalidateNextCache({ scope: "settings" });
    return reply.send({ config: parsed.data });
  });

  // Admin: Robots.txt Manager
  app.get("/api/admin/seo/robots", { preHandler: [authenticate] }, async (_req, reply) => {
    const res = await query(`SELECT value FROM settings WHERE key = 'robots_txt'`);
    const defaultContent = `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api\nSitemap: ${(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/$/, "")}/sitemap.xml`;
    return reply.send({
      content: typeof res.rows[0]?.value === "string" && res.rows[0].value.trim() ? res.rows[0].value : defaultContent
    });
  });

  app.put("/api/admin/seo/robots", { preHandler: [authenticate] }, async (req, reply) => {
    const parsed = RobotsSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid robots.txt content" });
    const lines = parsed.data.content.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    const hasUserAgent = lines.some((l) => /^user-agent\s*:/i.test(l));
    if (lines.length > 0 && !hasUserAgent) {
      return reply.code(400).send({ error: "Robots.txt must include at least one 'User-agent:' directive." });
    }
    await query(
      `INSERT INTO settings (key, value) VALUES ('robots_txt', $1::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [JSON.stringify(parsed.data.content)]
    );
    await cache.bumpVersion();
    return reply.send({ content: parsed.data.content });
  });

  // Admin: Redirect Manager + Chain detection
  app.get("/api/admin/redirects", { preHandler: [authenticate] }, async (_req, reply) => {
    const res = await query(`SELECT * FROM redirects ORDER BY created_at DESC`);
    const rows = res.rows as Array<{ id: number; old_path: string; new_path: string; status_code: number; is_active: boolean; hits: number; created_at: string }>;
    const byOld = new Map(rows.map((r) => [r.old_path, r]));
    const items = rows.map((r) => ({
      ...r,
      has_chain: Boolean(byOld.get(r.new_path))
    }));
    return reply.send({ items });
  });

  app.post("/api/admin/redirects", { preHandler: [authenticate] }, async (req, reply) => {
    const parsed = RedirectSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid redirect" });
    const paths = redirectPaths(parsed.data.old_path, parsed.data.new_path);
    if (!paths) return reply.code(400).send({ error: "Enter a valid source path and a different destination." });
    const { from: oldPath, to: newPath } = paths;
    if (parsed.data.is_active && await createsRedirectLoop(oldPath, newPath)) {
      return reply.code(400).send({ error: "This redirect would create a loop." });
    }
    const res = await query(
      `INSERT INTO redirects (old_path, new_path, status_code, is_active)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (old_path) DO UPDATE SET new_path = EXCLUDED.new_path, status_code = EXCLUDED.status_code, is_active = EXCLUDED.is_active, updated_at = NOW()
       RETURNING *`,
      [oldPath, newPath, parsed.data.status_code, parsed.data.is_active]
    );
    return reply.code(201).send({ redirect: res.rows[0] });
  });

  app.put("/api/admin/redirects/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = RedirectSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid redirect" });
    const paths = redirectPaths(parsed.data.old_path, parsed.data.new_path);
    if (!paths) return reply.code(400).send({ error: "Enter a valid source path and a different destination." });
    const { from: oldPath, to: newPath } = paths;
    if (parsed.data.is_active && await createsRedirectLoop(oldPath, newPath)) {
      return reply.code(400).send({ error: "This redirect would create a loop." });
    }
    const res = await query(
      `UPDATE redirects SET old_path = $1, new_path = $2, status_code = $3, is_active = $4, updated_at = NOW()
       WHERE id = $5 RETURNING *`,
      [oldPath, newPath, parsed.data.status_code, parsed.data.is_active, Number(id)]
    );
    if (res.rowCount === 0) return reply.code(404).send({ error: "Redirect not found" });
    return reply.send({ redirect: res.rows[0] });
  });

  app.delete("/api/admin/redirects/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    await query(`DELETE FROM redirects WHERE id = $1`, [Number(id)]);
    return reply.send({ ok: true });
  });

  // Admin: 404 Logs
  app.get("/api/admin/404-logs", { preHandler: [authenticate] }, async (_req, reply) => {
    const res = await query(`SELECT * FROM not_found_logs ORDER BY hits DESC, last_seen_at DESC LIMIT 100`);
    return reply.send({ items: res.rows });
  });

  app.delete("/api/admin/404-logs/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    await query(`DELETE FROM not_found_logs WHERE id = $1`, [Number(id)]);
    return reply.send({ ok: true });
  });

  // Admin: Internal Linking Analyzer (Broken links, Orphan pages, Suggestions)
  app.get("/api/admin/seo/internal-links", { preHandler: [authenticate] }, async (_req, reply) => {
    const [postsRes, pagesRes, catsRes, tagsRes, authorsRes, formsRes, redirectsRes] = await Promise.all([
      query(`SELECT id, title, slug, content_html, category_id, focus_keyword FROM posts WHERE status = 'published'`),
      query(`SELECT id, title, slug, content_html FROM pages WHERE status = 'published'`),
      query<{ slug: string }>(`SELECT slug FROM categories`),
      query<{ slug: string }>(`SELECT slug FROM tags`),
      query<{ id: number }>(`SELECT id FROM users WHERE status = 'active' AND role <> 'subscriber'`),
      query<{ slug: string }>(`SELECT slug FROM forms WHERE status = 'published'`),
      query<{ old_path: string; new_path: string }>(`SELECT old_path, new_path FROM redirects WHERE is_active = TRUE`)
    ]);
    const posts = postsRes.rows as Array<{ id: number; title: string; slug: string; content_html: string; category_id: number | null; focus_keyword: string }>;
    const pages = pagesRes.rows as Array<{ id: number; title: string; slug: string; content_html: string }>;
    const validPaths = new Set<string>(["/", "/blog", "/about", "/contact", "/privacy-policy", "/terms-and-conditions"]);
    for (const p of posts) validPaths.add(`/blog/${p.slug}`);
    for (const pg of pages) validPaths.add(`/${pg.slug}`);
    for (const c of catsRes.rows) validPaths.add(`/category/${c.slug}`);
    for (const t of tagsRes.rows) validPaths.add(`/tag/${t.slug}`);
    for (const u of authorsRes.rows) validPaths.add(`/author/${u.id}`);
    for (const f of formsRes.rows) validPaths.add(`/forms/${f.slug}`);

    const inboundCounts = new Map<string, number>();
    for (const p of posts) inboundCounts.set(`/blog/${p.slug}`, 0);

    const brokenLinks: Array<{ sourceTitle: string; sourceUrl: string; brokenHref: string }> = [];
    const reported = new Set<string>();
    const redirects = new Map(redirectsRes.rows.map((row) => [canonicalPath(row.old_path), row.new_path]));

    const allDocs = [
      ...posts.map((p) => ({ title: p.title, url: `/blog/${p.slug}`, html: p.content_html || "" })),
      ...pages.map((pg) => ({ title: pg.title, url: `/${pg.slug}`, html: pg.content_html || "" }))
    ];

    for (const doc of allDocs) {
      for (const raw of htmlLinkTargets(doc.html)) {
        const href = localLinkPath(raw, doc.url);
        if (!href) continue;
        const key = doc.url + "|" + href;
        if (reported.has(key)) continue;
        reported.add(key);
        if (inboundCounts.has(href) && href !== doc.url) {
          inboundCounts.set(href, (inboundCounts.get(href) || 0) + 1);
        }
        // This analyzer checks content URLs, not static assets or external destinations.
        if (!redirectEndsAtValidPath(href, redirects, validPaths) && !/^\/(?:images|uploads|api|css|fonts)\//.test(href)) {
          brokenLinks.push({ sourceTitle: doc.title, sourceUrl: doc.url, brokenHref: href });
        }
      }
    }

    const orphanPosts = posts
      .filter((p) => (inboundCounts.get(`/blog/${p.slug}`) || 0) === 0)
      .map((p) => ({ id: p.id, title: p.title, url: `/blog/${p.slug}` }));

    const suggestions = posts.map((p) => {
      const candidates = posts
        .filter((other) => other.id !== p.id)
        .filter((other) => {
          const sameCat = other.category_id && p.category_id && other.category_id === p.category_id;
          const kwMatch = other.focus_keyword && p.content_html?.toLowerCase().includes(other.focus_keyword.toLowerCase());
          return sameCat || kwMatch;
        })
        .slice(0, 3)
        .map((other) => ({
          targetId: other.id,
          targetTitle: other.title,
          targetUrl: `/blog/${other.slug}`,
          anchorSuggestion: other.focus_keyword || other.title
        }));
      return {
        postId: p.id,
        postTitle: p.title,
        postUrl: `/blog/${p.slug}`,
        inboundCount: inboundCounts.get(`/blog/${p.slug}`) || 0,
        suggestions: candidates
      };
    });

    return reply.send({ brokenLinks, orphanPosts, suggestions });
  });
}
