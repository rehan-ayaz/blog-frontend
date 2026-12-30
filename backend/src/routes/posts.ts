import { atomicMutation } from "../utils/atomic-mutation.js";
import { afterCommit } from "../db/transaction-context.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { toPostSlug, postSlugCandidate } from "../post-slug.js";
import { matchesContentEtag, postListRevision, publicContentCacheVersion } from "../cache/public-content-version.js";
import { cache } from "../cache/redis.js";
import { query } from "../db/pool.js";
import { authenticate, requireRole } from "../plugins/auth.js";
import { sha256Hex } from "../utils/crypto.js";
import { refreshPublicContent } from "../utils/revalidate.js";
import { recordSchemaRejection } from "../utils/schema-audit.js";
import { sanitizeBlogHtml } from "../utils/sanitize.js";
import { cmsApiPostContext } from "../utils/cms-api-bridge.js";
import { analyzeSavedSeo } from "../seo-analysis.js";
import { contentFaqInput as FaqSchema, customSchemaProblem, postSchemaTypes, publicContentSchemaFields } from "../seo-schema.js";
import { seoEditorOptionsInput, seoRedirectProblem } from "../seo-editor-options.js";
import { env } from "../config/env.js";
import { safeBrandImage } from "../site-config.js";

const PostUpsertSchema = z.object({
  title: z.string().min(3).max(255),
  slug: z.string().min(2).max(255).regex(/^[a-z0-9-]+$/).optional(),
  excerpt: z.string().max(1000).default(""),
  content_html: z.string().min(1).max(500000),
  featured_image: z.string().min(1).max(2000).refine(v => Boolean(safeBrandImage(v))).default("/images/posts/featured-lg.jpg"),
  category_id: z.number().int().positive().nullable().optional(),
  author_id: z.number().int().positive().nullable().optional(),
  status: z.enum(["published", "draft", "pending", "scheduled", "archived", "trash"]).default("draft"),
  published_at: z.iso.datetime({ offset: true }).nullable().optional(),
  tags: z.array(z.string().max(100)).max(100).default([]),
  is_featured: z.boolean().default(false),
  is_editors_pick: z.boolean().default(false),
  is_trending: z.boolean().default(false),
  show_toc: z.boolean().default(true),
  post_format: z.enum(["standard", "video", "audio", "gallery"]).default("standard"),
  reading_time: z.number().int().min(1).max(120).default(4),
  meta_title: z.string().max(255).default(""),
  meta_description: z.string().max(500).default(""),
  canonical_url: z.string().max(500).default(""),
  focus_keyword: z.string().max(160).default(""),
  secondary_keywords: z.string().max(500).default(""),
  robots_meta: z.string().max(64).default("index,follow"),
  og_title: z.string().max(255).default(""),
  og_description: z.string().max(500).default(""),
  og_image: z.string().max(500).refine(v => !v || Boolean(safeBrandImage(v))).default(""),
  twitter_card: z.string().max(40).default("summary_large_image"),
  seo_options: seoEditorOptionsInput.optional(),
  schema_type: z.enum(postSchemaTypes).optional(),
  custom_schema_json: z.string().max(20000).optional(),
  comments_enabled: z.boolean().default(true),
  faqs: z.array(FaqSchema).max(40).default([])
}).refine((post) => post.status !== "scheduled" || !!post.published_at, {
  path: ["published_at"], message: "Choose a date and time for scheduled publication."
});

function writerScope(req: FastifyRequest): { id: number; statuses: string[] } | null {
  const role = req.authUser?.role;
  if (role !== "author" && role !== "contributor") return null;
  return { id: Number(req.authUser?.sub), statuses: role === "author"
    ? ["draft", "pending", "published"]
    : ["draft", "pending"] };
}

function permittedWriterInput(scope: NonNullable<ReturnType<typeof writerScope>>, data: z.infer<typeof PostUpsertSchema>) {
  return scope.statuses.includes(data.status) &&
    (data.author_id == null || data.author_id === scope.id) &&
    !data.is_featured && !data.is_editors_pick && !data.is_trending &&
    !data.custom_schema_json && data.seo_options?.redirect === undefined &&
    data.seo_options?.schemas === undefined && data.seo_options?.primarySchema === undefined &&
    (data.status === "published" || !data.published_at);
}

async function recordPostRevision(
  postId: number,
  userId: number,
  title: string,
  excerpt: string,
  contentHtml: string
): Promise<void> {
  const userRes = await query<{ name: string }>("SELECT name FROM users WHERE id = $1 LIMIT 1", [userId]);
  const authorName = userRes.rows[0]?.name || "Admin";
  await query(
    `INSERT INTO post_revisions (post_id, author_id, author_name, title, excerpt, content_html)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [postId, userId, authorName, title, excerpt, contentHtml]
  );
}

async function syncPostTags(postId: number, tagNames: string[], preserveSharedNames = false): Promise<void> {
  await query("DELETE FROM post_tags WHERE post_id = $1", [postId]);
  for (const raw of tagNames) {
    const clean = raw.trim();
    if (!clean) continue;
    const slug = toSlug(clean);
    if (!slug) continue;
    const t = await query<{ id: number }>(
      `INSERT INTO tags (name, slug) VALUES ($1, $2)
       ON CONFLICT (slug) ${preserveSharedNames ? "DO NOTHING" : "DO UPDATE SET name = EXCLUDED.name"}
       RETURNING id`,
      [clean, slug]
    );
    const tagId = t.rows[0]?.id ?? (preserveSharedNames
      ? (await query<{ id: number }>("SELECT id FROM tags WHERE slug = $1", [slug])).rows[0]?.id
      : undefined);
    if (tagId) {
      await query("INSERT INTO post_tags (post_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [postId, tagId]);
    }
  }
}

async function syncApiPostTagIds(postId: number, ids: number[]): Promise<void> {
  await query("WITH cleared AS (DELETE FROM post_tags WHERE post_id=$1 AND NOT(tag_id=ANY($2::int[]))) " +
    "INSERT INTO post_tags(post_id,tag_id) SELECT $1,id FROM tags WHERE id=ANY($2::int[]) ON CONFLICT DO NOTHING", [postId, ids]);
}

function toSlug(title: string): string {
  return title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export async function postsRoutes(app: FastifyInstance): Promise<void> {
  // Public: list published posts with Redis caching + ETag
  app.get("/api/posts", async (req, reply) => {
    reply.header("Cache-Control", (process.env.CONTENTFLOW_USE_HOSTED_DATABASE === "true" || process.env.CONTENTFLOW_NEON_DATABASE_URL !== undefined)
      ? "no-store" : "public, max-age=60, stale-while-revalidate=300");
    const q = req.query as {
      category?: string;
      tag?: string;
      author?: string;
      search?: string;
      page?: string;
      limit?: string;
      ids?: string;
    };
    const page = Math.min(1000000, Math.max(1, Math.floor(Number(q.page) || 1)));
    const limit = Math.min(50, Math.max(1, Math.floor(Number(q.limit) || 12)));
    const offset = (page - 1) * limit;
    const category = q.category?.trim() || "";
    const tag = q.tag?.trim() || "";
    const author = q.author?.trim() || "";
    const search = q.search?.trim() || "";
    const ids = typeof q.ids === "string" ? q.ids.split(",").map(Number) : undefined;
    if (q.ids !== undefined && (!ids?.length || ids.length > 50 ||
        ids.some((id) => !Number.isInteger(id) || id < 1 || id > 2147483647))) {
      return reply.code(400).send({ error: "Select between 1 and 50 valid post IDs" });
    }

    const version = await publicContentCacheVersion(await cache.getVersion(), query<{ revision: string }>);
    const revision = postListRevision(version, await cache.getPostVersion());
    reply.header("X-Content-Revision", revision);
    const cacheKey = `cf:v${revision}:posts:list-v2:${JSON.stringify([category, tag, author, search, page, limit, ids])}`;
    const cached = await cache.get<{ items: unknown[]; total: number; page: number; limit: number }>(cacheKey);
    if (cached) {
      const etag = `"${sha256Hex(JSON.stringify(cached))}"`;
      reply.header("ETag", etag);
      if (matchesContentEtag(req.headers["if-none-match"], etag)) return reply.code(304).send();
      return reply.send(cached);
    }

    const payload=await cache.load(cacheKey,async()=>{
    const conditions: string[] = ["p.status = 'published'"];
    const params: unknown[] = [];
    if (ids) {
      params.push(ids);
      conditions.push(`p.id = ANY($${params.length}::int[])`);
    }
    if (category) {
      params.push(category);
      conditions.push(`c.slug = $${params.length}`);
    }
    if (tag) {
      params.push(tag);
      conditions.push(`EXISTS (SELECT 1 FROM post_tags pt INNER JOIN tags t ON t.id = pt.tag_id WHERE pt.post_id = p.id AND t.slug = $${params.length})`);
    }
    if (author && Number(author) > 0) {
      params.push(Number(author));
      conditions.push(`p.author_id = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(p.title ILIKE $${params.length} OR p.excerpt ILIKE $${params.length})`);
    }
    const whereClause = `WHERE ${conditions.join(" AND ")}`;

    const countRes = await query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM posts p LEFT JOIN categories c ON p.category_id = c.id ${whereClause}`,
      params
    );
    const total = countRes.rows[0]?.total ?? 0;

    params.push(limit, offset);
    const rowsRes = await query(
      `SELECT p.id, p.title, p.slug, p.excerpt, p.robots_meta, p.featured_image, p.is_featured, p.is_editors_pick,
              p.is_trending, p.post_format, p.reading_time, p.views_count, p.published_at,
              CASE WHEN u.status = 'active' THEN u.id END AS author_id,
              c.name AS category_name, c.slug AS category_slug,
              u.name AS author_name, u.avatar_url AS author_avatar
       FROM posts p
       LEFT JOIN categories c ON p.category_id = c.id
       LEFT JOIN users u ON p.author_id = u.id
       ${whereClause}
       ORDER BY p.published_at DESC NULLS LAST, p.id DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    const payload = { items: rowsRes.rows, total, page, limit };
    await cache.set(cacheKey, payload, 120);
    return payload;
    });
    const etag = `"${sha256Hex(JSON.stringify(payload))}"`;
    reply.header("ETag", etag);
    if (matchesContentEtag(req.headers["if-none-match"], etag)) return reply.code(304).send();
    return reply.send(payload);
  });

  // Public: get single published post by slug
  app.get("/api/posts/:slug", async (req, reply) => {
    const { slug } = req.params as { slug: string };
    reply.header("Cache-Control", "no-store");
    const version = await publicContentCacheVersion(await cache.getVersion(), query<{ revision: string }>);
    const scoped = await cache.getPostVersion(slug);
    const cacheKey = `cf:v${version}:post-schema-1:${scoped}:${slug}`;
    const cached = await cache.get<Record<string, unknown>>(cacheKey);
    if (cached) {
      return reply.send(cached);
    }

    const payload=await cache.load(cacheKey,async()=>{
    const postRes = await query(
      `SELECT p.*, CASE WHEN u.status = 'active' THEN u.id END AS author_id,
              c.name AS category_name, c.slug AS category_slug,
              u.name AS author_name, u.avatar_url AS author_avatar, u.bio AS author_bio,
              cover.alt_text AS featured_image_alt
       FROM posts p
       LEFT JOIN categories c ON p.category_id = c.id
       LEFT JOIN users u ON p.author_id = u.id
       LEFT JOIN LATERAL (
         SELECT m.alt_text FROM media m WHERE m.url = p.featured_image ORDER BY m.id DESC LIMIT 1
       ) cover ON TRUE
       WHERE p.slug = $1 AND p.status = 'published'
       LIMIT 1`,
      [slug]
    );
    const post = postRes.rows[0];
    if (!post) return null;

    void query("UPDATE posts SET views_count = views_count + 1 WHERE id = $1", [post.id]).catch(() => {});

    const [commentsRes, tagsRes, relatedRes] = await Promise.all([
      query(
        `WITH RECURSIVE visible AS (
           SELECT id, author_name, content, created_at, parent_id
           FROM comments WHERE post_id = $1 AND status = 'approved' AND parent_id IS NULL
           UNION ALL
           SELECT c.id, c.author_name, c.content, c.created_at, c.parent_id
           FROM comments c JOIN visible v ON v.id = c.parent_id
           WHERE c.post_id = $1 AND c.status = 'approved'
         ) SELECT * FROM visible ORDER BY created_at ASC`,
        [post.id]
      ),
      query(
        `SELECT t.id, t.name, t.slug FROM tags t INNER JOIN post_tags pt ON pt.tag_id = t.id WHERE pt.post_id = $1 ORDER BY t.name ASC`,
        [post.id]
      ),
      query(
        `SELECT p.id, p.title, p.slug, p.excerpt, p.featured_image, p.reading_time, p.published_at,
                c.name AS category_name, c.slug AS category_slug
         FROM posts p
         LEFT JOIN categories c ON p.category_id = c.id
         WHERE p.status = 'published' AND p.id <> $1
         ORDER BY (p.category_id = $2) DESC, p.published_at DESC NULLS LAST
         LIMIT 3`,
        [post.id, post.category_id ?? 0]
      )
    ]);

    const payload = { post: { ...post, ...publicContentSchemaFields(post, "post") }, comments: commentsRes.rows, tags: tagsRes.rows, related: relatedRes.rows };
    await cache.set(cacheKey, payload, 180);
    return payload;
    });
    if(!payload)return reply.code(404).send({error:"Post not found"});
    return reply.send(payload);
  });

  // Admin: list all posts with filtering, sorting, pagination, tags & counts
  app.get("/api/admin/posts", { preHandler: [authenticate] }, async (req, reply) => {
    const q = req.query as {
      status?: string;
      search?: string;
      category_id?: string;
      date?: string;
      sort?: string;
      dir?: string;
      page?: string;
      limit?: string;
    };

    const page = Math.max(1, Number(q.page ?? 1) || 1);
    const limit = Math.min(50, Math.max(1, Number(q.limit ?? 10) || 10));
    const offset = (page - 1) * limit;

    const conditions: string[] = [];
    const params: unknown[] = [];
    const scope = writerScope(req);
    if (scope) {
      params.push(scope.id);
      conditions.push("p.author_id = $1");
    }

    if (q.status && q.status !== "all") {
      params.push(q.status);
      conditions.push(`p.status = $${params.length}`);
    } else {
      conditions.push(`p.status <> 'trash'`);
    }

    if (q.search?.trim()) {
      params.push(`%${q.search.trim()}%`);
      conditions.push(`(p.title ILIKE $${params.length} OR p.slug ILIKE $${params.length})`);
    }
    if (q.category_id && Number(q.category_id) > 0) {
      params.push(Number(q.category_id));
      conditions.push(`p.category_id = $${params.length}`);
    }
    if (q.date && /^\d{4}-\d{2}$/.test(q.date)) {
      params.push(q.date);
      conditions.push(`TO_CHAR(COALESCE(p.published_at, p.created_at), 'YYYY-MM') = $${params.length}`);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const sortDir = q.dir === "asc" ? "ASC" : "DESC";
    const sortCol =
      q.sort === "title"
        ? `p.title ${sortDir}`
        : q.sort === "author"
          ? `u.name ${sortDir} NULLS LAST`
          : q.sort === "id"
            ? "p.id DESC"
            : `COALESCE(p.published_at, p.updated_at) ${sortDir}`;

    const [countRes, countsRes] = await Promise.all([
      query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM posts p ${whereClause}`, params),
      query<{
        all: number;
        published: number;
        draft: number;
        pending: number;
        scheduled: number;
        trash: number;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE status <> 'trash')::int AS all,
           COUNT(*) FILTER (WHERE status = 'published')::int AS published,
           COUNT(*) FILTER (WHERE status = 'draft')::int AS draft,
           COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
           COUNT(*) FILTER (WHERE status = 'scheduled')::int AS scheduled,
           COUNT(*) FILTER (WHERE status = 'trash')::int AS trash
         FROM posts${scope ? " WHERE author_id = $1" : ""}`,
        scope ? [scope.id] : []
      )
    ]);

    params.push(limit, offset);
    const rows = await query(
      `SELECT p.id, p.title, p.slug, p.status, p.category_id, p.featured_image,
              p.content_html, p.meta_title, p.meta_description, p.excerpt, p.focus_keyword, p.secondary_keywords, p.canonical_url, p.robots_meta, p.seo_options,
              (SELECT value FROM settings WHERE key = 'seo_robots_index') AS global_index_setting,
              (SELECT value FROM settings WHERE key = 'site_title') AS site_title_setting,
              (SELECT value FROM settings WHERE key = 'robots_txt') AS robots_txt_setting,
              EXISTS(SELECT 1 FROM redirects r WHERE r.is_active=TRUE AND r.old_path IN ('/blog/' || p.slug, '/blog/' || p.slug || '/')) AS active_redirect,
              (SELECT m.alt_text FROM media m WHERE m.url = p.featured_image ORDER BY m.id DESC LIMIT 1) AS featured_image_alt,
              p.is_featured, p.is_editors_pick, p.is_trending, p.published_at, p.created_at, p.updated_at,
              c.name AS category_name, u.name AS author_name, p.author_id,
              COALESCE(ARRAY_AGG(t.id ORDER BY t.id) FILTER (WHERE t.id IS NOT NULL), '{}') AS tag_ids,
              COALESCE(ARRAY_AGG(t.name) FILTER (WHERE t.name IS NOT NULL), '{}') AS tags
       FROM posts p
       LEFT JOIN categories c ON p.category_id = c.id
       LEFT JOIN users u ON p.author_id = u.id
       LEFT JOIN post_tags pt ON pt.post_id = p.id
       LEFT JOIN tags t ON t.id = pt.tag_id
       ${whereClause}
       GROUP BY p.id, c.name, u.name
       ORDER BY ${sortCol}, p.id DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    return reply.send({
      items: rows.rows.map(({ content_html, meta_title, meta_description, excerpt, focus_keyword, secondary_keywords, canonical_url, robots_meta, featured_image_alt, seo_options, global_index_setting, site_title_setting, robots_txt_setting, active_redirect, ...item }) => {
        const result = analyzeSavedSeo({ ...item, title: item.title, slug: item.slug, content_html, meta_title, meta_description, excerpt, focus_keyword, secondary_keywords, canonical_url, robots_meta, featured_image_alt, seo_options }, "post", { globalIndexEnabled: global_index_setting !== false, siteTitle: typeof site_title_setting === "string" ? site_title_setting : "",robotsTxt:typeof robots_txt_setting==="string"?robots_txt_setting:"",redirectConfigured:!!seo_options?.redirect||active_redirect===true });
        return { ...item, seo_score: result.score, seo_score_unavailable: result.unavailable };
      }),
      total: countRes.rows[0]?.total ?? 0,
      page,
      limit,
      counts: countsRes.rows[0]
    });
  });

  // Admin: quick edit post (title, slug, category, tags, status)
  app.patch("/api/admin/posts/:id/quick-edit", { preHandler: [authenticate] }, atomicMutation(async (req, reply) => {
    const { id } = req.params as { id: string };
    const QuickEditSchema = z.strictObject({
      title: z.string().min(1).max(255).optional(),
      slug: z.string().min(1).max(255).regex(/^[a-z0-9-]+$/).optional(),
      category_id: z.number().int().positive().nullable().optional(),
      status: z.enum(["published", "draft", "pending", "scheduled", "archived", "trash"]).optional(),
      tags: z.array(z.string().min(1).max(80)).optional()
    });

    const parsed = QuickEditSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid quick edit input", details: parsed.error.flatten() });
    }
    const d = parsed.data;
    const postId = Number(id);

    const existing = await query<{ id: number; title: string; slug: string; category_id: number | null; status: string }>(
      "SELECT id, title, slug, category_id, status FROM posts WHERE id = $1 LIMIT 1",
      [postId]
    );
    const cur = existing.rows[0];
    if (!cur) return reply.code(404).send({ error: "Post not found" });

    const nextTitle = d.title ?? cur.title;
    const nextSlug = d.slug ?? cur.slug;
    const nextCat = d.category_id === undefined ? cur.category_id : d.category_id;
    const nextStatus = d.status ?? cur.status;

    const updated = await query(
      `UPDATE posts SET
         title = $1, slug = $2, category_id = $3, status = $4::varchar,
         published_at = CASE WHEN $4::varchar = 'published' AND published_at IS NULL THEN NOW() ELSE published_at END,
         updated_at = NOW()
       WHERE id = $5
       RETURNING id, title, slug, status, category_id, updated_at`,
      [nextTitle, nextSlug, nextCat, nextStatus, postId]
    );

    if (d.tags !== undefined) {
      await query("DELETE FROM post_tags WHERE post_id = $1", [postId]);
      for (const rawTag of d.tags) {
        const name = rawTag.trim();
        if (!name) continue;
        const tSlug = toSlug(name);
        const tagRes = await query<{ id: number }>(
          `INSERT INTO tags (name, slug) VALUES ($1, $2)
           ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
           RETURNING id`,
          [name, tSlug]
        );
        if (tagRes.rows[0]?.id) {
          await query(
            "INSERT INTO post_tags (post_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
            [postId, tagRes.rows[0].id]
          );
        }
      }
    }

    await query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address)
       VALUES ($1, 'post.quick_edit', 'post', $2, $3::jsonb, $4)`,
      [Number(req.authUser?.sub ?? 1), id, JSON.stringify(d), req.ip]
    );
    await afterCommit(() => refreshPublicContent());
    return reply.send({ post: updated.rows[0] });
  }));

  // Admin: bulk post actions
  app.post("/api/admin/posts/bulk", { preHandler: [authenticate, requireRole(["admin", "editor"])] }, atomicMutation(async (req, reply) => {
    const BulkSchema = z.object({
      ids: z.array(z.number().int().positive().max(2147483647)).min(1).max(100),
      action: z.enum(["trash", "restore", "publish", "draft", "delete"])
    });
    const parsed = BulkSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid bulk action payload" });
    }
    const { ids, action } = parsed.data;

    if (action === "delete") {
      await query("DELETE FROM posts WHERE id = ANY($1::int[])", [ids]);
    } else {
      const nextStatus =
        action === "trash"
          ? "trash"
          : action === "publish"
            ? "published"
            : "draft";
      await query(
        `UPDATE posts SET
           status = $1::varchar,
           published_at = CASE WHEN $1::varchar = 'published' AND published_at IS NULL THEN NOW() ELSE published_at END,
           updated_at = NOW()
         WHERE id = ANY($2::int[])`,
        [nextStatus, ids]
      );
    }

    await query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address)
       VALUES ($1, $2, 'post', 'bulk', $3::jsonb, $4)`,
      [Number(req.authUser?.sub ?? 1), `post.bulk_${action}`, JSON.stringify({ ids }), req.ip]
    );
    await afterCommit(() => refreshPublicContent());
    return reply.send({ ok: true, count: ids.length });
  }));

  // Admin: get single post by ID
  app.get("/api/admin/posts/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const scope = writerScope(req);
    const res = await query(
      `SELECT p.*, c.name AS category_name, c.slug AS category_slug, u.name AS author_name,
              (SELECT m.alt_text FROM media m WHERE m.url = p.featured_image ORDER BY m.id DESC LIMIT 1) AS featured_image_alt,
              COALESCE(ARRAY_AGG(t.id ORDER BY t.id) FILTER (WHERE t.id IS NOT NULL), '{}') AS tag_ids,
              COALESCE(ARRAY_AGG(t.name) FILTER (WHERE t.id IS NOT NULL), '{}') AS tags
       FROM posts p
       LEFT JOIN categories c ON p.category_id = c.id
       LEFT JOIN users u ON p.author_id = u.id
       LEFT JOIN post_tags pt ON pt.post_id = p.id
       LEFT JOIN tags t ON t.id = pt.tag_id
       WHERE p.id = $1 AND ($2::int IS NULL OR p.author_id = $2)
       GROUP BY p.id, c.id, u.id
       LIMIT 1`,
      [Number(id), scope?.id ?? null]
    );
    if (!res.rows[0]) return reply.code(404).send({ error: "Post not found" });
    return reply.send({ post: res.rows[0] });
  });

  // Admin: duplicate post
  app.post("/api/admin/posts/:id/duplicate", { preHandler: [authenticate] }, atomicMutation(async (req, reply) => {
    const { id } = req.params as { id: string };
    const srcRes = await query("SELECT * FROM posts WHERE id = $1 LIMIT 1", [Number(id)]);
    const src = srcRes.rows[0];
    if (!src) return reply.code(404).send({ error: "Post not found" });
    const suffix = Date.now().toString().slice(-4);
    const ins = await query<{ id: number; slug: string }>(
      `INSERT INTO posts (
         title, slug, excerpt, content_html, featured_image, category_id, author_id,
         status, is_featured, is_editors_pick, is_trending, show_toc, post_format, reading_time,
         meta_title, meta_description, canonical_url, focus_keyword, secondary_keywords,
         robots_meta, og_title, og_description, og_image, twitter_card, faqs
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,'draft',FALSE,FALSE,FALSE,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::jsonb)
       RETURNING id, slug`,
      [
        `${src.title} (Copy)`,
        `${src.slug}-copy-${suffix}`,
        src.excerpt,
        src.content_html,
        src.featured_image,
        src.category_id,
        src.author_id,
        src.show_toc ?? true,
        src.post_format,
        src.reading_time,
        src.meta_title,
        src.meta_description,
        src.canonical_url,
        src.focus_keyword || "",
        src.secondary_keywords || "",
        src.robots_meta || "index,follow",
        src.og_title || "",
        src.og_description || "",
        src.og_image || "",
        src.twitter_card || "summary_large_image",
        JSON.stringify(src.faqs || [])
      ]
    );
    const newId = ins.rows[0]!.id;
    await query(`INSERT INTO post_tags (post_id, tag_id) SELECT $1, tag_id FROM post_tags WHERE post_id = $2`, [newId, src.id]);
    await afterCommit(() => cache.bumpVersion());
    return reply.code(201).send({ post: ins.rows[0] });
  }));

  // Admin: create post
  app.post("/api/admin/posts", { preHandler: [authenticate] }, atomicMutation(async (req, reply) => {
    const parsed = (cmsApiPostContext.has(req) ? PostUpsertSchema : PostUpsertSchema.strict()).safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
    }
    const d = parsed.data;
    const scope = writerScope(req);
    if (scope && !permittedWriterInput(scope, d)) return reply.code(403).send({ error: "Post changes exceed your permissions" });
    const schemaError = customSchemaProblem(d.custom_schema_json ?? "", "post");
    if (schemaError) {
      await recordSchemaRejection(req, "schema_post", "new", schemaError);
      return reply.code(400).send({ error: "Custom JSON-LD: " + schemaError });
    }
    const baseSlug = d.slug || toPostSlug(d.title);
    const cleanHtml = sanitizeBlogHtml(d.content_html);
    const authorId = scope?.id ?? d.author_id ?? Number(req.authUser?.sub ?? 1);
    const publishedAt = d.published_at || (d.status === "published" ? new Date().toISOString() : null);

    let created: { id: number; slug: string } | undefined;
    for (let attempt = 1; attempt <= (d.slug ? 1 : 100); attempt++) {
      const slug = postSlugCandidate(baseSlug, attempt);
      const redirectError = seoRedirectProblem(d.seo_options?.redirect, "/blog/" + slug, env.NEXT_PUBLIC_SITE_URL);
      if (redirectError) return reply.code(400).send({ error: redirectError });
      const inserted = await query<{ id: number; slug: string }>(
      `INSERT INTO posts (
        title, slug, excerpt, content_html, featured_image, category_id, author_id,
        status, is_featured, is_editors_pick, is_trending, show_toc, post_format, reading_time,
        meta_title, meta_description, canonical_url, focus_keyword, secondary_keywords,
        robots_meta, og_title, og_description, og_image, twitter_card, schema_type, custom_schema_json, comments_enabled,
        faqs, published_at, seo_options
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28::jsonb,$29,$30::jsonb)
      ON CONFLICT (slug) DO NOTHING RETURNING id, slug`,
      [
        d.title, slug, d.excerpt, cleanHtml, d.featured_image, d.category_id ?? null, authorId,
        d.status, d.is_featured, d.is_editors_pick, d.is_trending, d.show_toc, d.post_format, d.reading_time,
        d.meta_title || d.title, d.meta_description || d.excerpt, d.canonical_url,
        d.focus_keyword, d.secondary_keywords, d.robots_meta, d.og_title, d.og_description, d.og_image, d.twitter_card,
        d.schema_type ?? "Automatic", d.custom_schema_json ?? "", d.comments_enabled,
        JSON.stringify(d.faqs), publishedAt, JSON.stringify(d.seo_options ?? {})
      ]
    );
      created = inserted.rows[0];
      if (created) break;
    }
    if (!created) return reply.code(409).send({ error: "This slug is already in use. Choose another slug." });
    const { id: newId, slug } = created;
    const api = cmsApiPostContext.get(req);
    if (api) await syncApiPostTagIds(newId, api.tagIds ?? []);
    else await syncPostTags(newId, d.tags, !!scope);
    await recordPostRevision(newId, Number(req.authUser?.sub ?? 1), d.title, d.excerpt, cleanHtml);

    await query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, ip_address)
       VALUES ($1, 'post.create', 'post', $2, $3)`,
      [Number(req.authUser?.sub ?? 1), String(newId), api ? "" : req.ip]
    );
    await afterCommit(() => refreshPublicContent(slug));
    return reply.code(201).send({ post: api ? { ...created, status: d.status, published_at: publishedAt } : created });
  }));

  // Admin: update post
  app.put("/api/admin/posts/:id", { preHandler: [authenticate] }, atomicMutation(async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = (cmsApiPostContext.has(req) ? PostUpsertSchema : PostUpsertSchema.strict()).safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
    }
    const d = parsed.data;
    const scope = writerScope(req);
    if (scope && !permittedWriterInput(scope, d)) return reply.code(403).send({ error: "Post changes exceed your permissions" });
    const slug = d.slug || toPostSlug(d.title);
    const redirectError = seoRedirectProblem(d.seo_options?.redirect, "/blog/" + slug, env.NEXT_PUBLIC_SITE_URL);
    if (redirectError) return reply.code(400).send({ error: redirectError });
    const api = cmsApiPostContext.get(req);
    const schemaError = customSchemaProblem(d.custom_schema_json ?? "", "post");
    if (schemaError) {
      const existing = await query<{ custom_schema_json: string }>("SELECT custom_schema_json FROM posts WHERE id=$1 AND ($2::int IS NULL OR author_id=$2)", [Number(id), scope?.id ?? null]);
      if (existing.rows[0]?.custom_schema_json !== d.custom_schema_json) {
        await recordSchemaRejection(req, "schema_post", id, schemaError);
        return reply.code(400).send({ error: "Custom JSON-LD: " + schemaError });
      }
    }
    const cleanHtml = api && !api.normalizeContent ? d.content_html : sanitizeBlogHtml(d.content_html);
    const updated = await query<{ id: number; slug: string; status: string; published_at?: Date | null }>(
      `UPDATE posts SET
        title = $1, slug = $2, excerpt = $3, content_html = $4, featured_image = $5,
        category_id = $6, author_id = COALESCE($7, author_id), status = $8::varchar, is_featured = $9, is_editors_pick = $10,
        is_trending = $11, show_toc = $12, post_format = $13, reading_time = $14, meta_title = $15,
        meta_description = $16, canonical_url = $17, focus_keyword = $18, secondary_keywords = $19,
        robots_meta = $20, og_title = $21, og_description = $22, og_image = $23, twitter_card = $24,
        schema_type = COALESCE($25::varchar, schema_type), custom_schema_json = COALESCE($26::text, custom_schema_json), comments_enabled = $27,
        faqs = $28::jsonb, seo_options = seo_options || COALESCE($35::jsonb, '{}'::jsonb),
        published_at = CASE WHEN $34::boolean THEN NULL ELSE COALESCE($29::timestamptz, CASE WHEN $8::varchar = 'published' AND published_at IS NULL THEN NOW() ELSE published_at END) END,
        updated_at = NOW()
      WHERE id = $30 AND ($31::int IS NULL OR (author_id = $31 AND status = ANY($32::varchar[]) AND NOT (is_featured OR is_editors_pick OR is_trending) AND COALESCE(custom_schema_json, '') = ''))
        AND ($33::timestamptz IS NULL OR updated_at=$33::timestamptz)
      RETURNING id, slug, status${api ? ", published_at" : ""}`,
      [
        d.title, slug, d.excerpt, cleanHtml, d.featured_image, d.category_id ?? null, d.author_id ?? null, d.status,
        d.is_featured, d.is_editors_pick, d.is_trending, d.show_toc, d.post_format, d.reading_time,
        api ? d.meta_title : d.meta_title || d.title, api ? d.meta_description : d.meta_description || d.excerpt, d.canonical_url,
        d.focus_keyword, d.secondary_keywords, d.robots_meta, d.og_title, d.og_description, d.og_image, d.twitter_card,
        d.schema_type ?? null, d.custom_schema_json ?? null, d.comments_enabled,
        JSON.stringify(d.faqs), d.published_at || null, Number(id), scope?.id ?? null, scope?.statuses ?? null,
        api?.expectedRevision ?? null, api?.clearPublication ?? false, JSON.stringify(d.seo_options ?? {})
      ]
    );

    if (!updated.rows[0]) return api ? reply.code(409).send({ error: "Post changed since it was read; reload and retry." }) : reply.code(404).send({ error: "Post not found" });
    if (!api) await syncPostTags(Number(id), d.tags, !!scope);
    else if (api.tagIds) await syncApiPostTagIds(Number(id), api.tagIds);
    await recordPostRevision(Number(id), Number(req.authUser?.sub ?? 1), d.title, d.excerpt, cleanHtml);

    await query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, ip_address)
       VALUES ($1, 'post.update', 'post', $2, $3)`,
      [Number(req.authUser?.sub ?? 1), id, api ? "" : req.ip]
    );
    await afterCommit(() => refreshPublicContent(slug));
    return reply.send({ post: updated.rows[0] });
  }));

  // Admin: post revisions history & restore
  app.get("/api/admin/posts/:id/revisions", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const scope = writerScope(req);
    const res = await query(
      `SELECT r.id, r.post_id, r.author_id, r.author_name, r.title, r.excerpt, r.content_html, r.created_at
       FROM post_revisions r JOIN posts p ON p.id = r.post_id
       WHERE r.post_id = $1 AND ($2::int IS NULL OR p.author_id = $2)
       ORDER BY r.created_at DESC
       LIMIT 30`,
      [Number(id), scope?.id ?? null]
    );
    return reply.send({ items: res.rows });
  });

  app.post("/api/admin/posts/:id/revisions/:revId/restore", { preHandler: [authenticate] }, atomicMutation(async (req, reply) => {
    const { id, revId } = req.params as { id: string; revId: string };
    const revRes = await query<{ title: string; excerpt: string; content_html: string }>(
      `SELECT title, excerpt, content_html FROM post_revisions WHERE id = $1 AND post_id = $2 LIMIT 1`,
      [Number(revId), Number(id)]
    );
    const rev = revRes.rows[0];
    if (!rev) return reply.code(404).send({ error: "Revision not found" });
    await query(
      `UPDATE posts SET title = $1, excerpt = $2, content_html = $3, updated_at = NOW() WHERE id = $4`,
      [rev.title, rev.excerpt, rev.content_html, Number(id)]
    );
    await recordPostRevision(Number(id), Number(req.authUser?.sub ?? 1), rev.title, rev.excerpt, rev.content_html);
    await afterCommit(() => refreshPublicContent());
    return reply.send({ ok: true, revision: rev });
  }));

  // Admin: delete post
  app.delete("/api/admin/posts/:id", { preHandler: [authenticate] }, atomicMutation(async (req, reply) => {
    const { id } = req.params as { id: string };
    await query("DELETE FROM posts WHERE id = $1", [Number(id)]);
    await afterCommit(() => refreshPublicContent());
    return reply.send({ ok: true });
  }));
}
