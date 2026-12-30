import { escapeCsvCell } from "../utils/csv.js";
import { contactFormIdSchema, contactFormSettingKey } from "../contact-form-selection.js";
import { storeDatabaseMedia } from "./database-media.js";
import { CloudinaryError } from "../utils/cloudinary-client.js";
import { scanUpload, UploadSecurityError, type UploadScanner } from "../utils/upload-security.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { cache } from "../cache/redis.js";
import { pool, query } from "../db/pool.js";

import { designSystemSchema } from "../design-system.js";
import { homepageSchema } from "../homepage.js";
import { contentFaqInput, customSchemaProblem, pageSchemaTypes } from "../seo-schema.js";
import { seoEditorOptionsInput, seoRedirectProblem } from "../seo-editor-options.js";
import { env } from "../config/env.js";
import {
  footerConfigSchema,
  headerConfigSchema,
  safeBrandImage,
  siteContactSchema,
  socialLinksSchema
} from "../site-config.js";
import { accountRoles, authenticate, requireRole } from "../plugins/auth.js";
import { hashPasswordAsync } from "../utils/crypto.js";
import { canSaveNewPassword, passwordStrength } from "../password-policy.js";
import { sanitizeBlogHtml, sanitizeHeadSnippet } from "../utils/sanitize.js";
import { invalidateNextCache } from "../utils/revalidate.js";
import type { sendActiveSiteEmail } from "../utils/email-profiles.js";
import { CampaignProblem, campaignList, campaignTestStatus, cleanCampaignHtml, drainNewsletterCampaigns, maxCampaignRecipients, queueCampaign, queueCampaignTest } from "../utils/newsletter-campaigns.js";
import { recordSchemaRejection } from "../utils/schema-audit.js";
import { auditManagerRoles, securityAlertActions, securityAlertWindowSql } from "./audit-records.js";
import { collectSecurityDevice } from "../utils/security-device.js";
import { publicSecurityContext, redactAuditRow } from "../utils/security-context.js";


const MediaListSchema = z.strictObject({
  type: z.enum(["all", "image", "video", "audio", "document"]).default("all"),
  search: z.string().trim().max(255).optional(),
  date: z.iso.date().optional(),
  page: z.coerce.number().int().min(1).max(100_000).optional(),
  limit: z.coerce.number().int().min(1).max(60).default(24)
});
const mediaId = z.coerce.number().int().min(1).max(2147483647);
const libraryMediaType = "CASE WHEN f.mime_type LIKE 'audio/%' THEN 'audio' ELSE m.type END";
const libraryMedia = "media m LEFT JOIN media_file_contents f ON f.media_id = m.id";
const libraryMediaFields = "m.*, f.mime_type, (f.id IS NOT NULL) AS stored_in_database, " + libraryMediaType + " AS type";

const MediaCreateSchema = z.strictObject({
  name: z.string().min(1).max(255),
  type: z.enum(["image", "video", "audio", "document"]).default("image"),
  folder: z.string().max(100).default("Uploads"),
  size: z.string().max(32).default("120 KB"),
  url: z.string().trim().min(1).max(2000).refine(value => !/[\\\s\x00-\x1f]/.test(value) && (/^https?:\/\//i.test(value) ? /^https?:\/\/[^/]/i.test(value) && !/^https?:\/\/[^/]*@/i.test(value) : /^\/(?!\/)/.test(value)), "Invalid media URL"),
  alt_text: z.string().max(255).default(""),
  title: z.string().max(255).default(""),
  description: z.string().max(1000).default(""),
  caption: z.string().max(500).default("")
});

const MediaUploadSchema = z.strictObject({
  filename: z.string().min(1).max(200),
  folder: z.string().max(100).default("Uploads"),
  alt_text: z.string().max(255).default(""),
  title: z.string().max(255).default(""),
  description: z.string().max(1000).default(""),
  caption: z.string().max(500).default(""),
  width: z.number().int().positive().nullable().optional(),
  height: z.number().int().positive().nullable().optional(),
  data_url: z.string().min(10).max(14_000_000)
});

const PageUpsertSchema = z.strictObject({
  title: z.string().min(1).max(255),
  slug: z.string().min(1).max(255).regex(/^[a-z0-9-]+$/),
  content_html: z.string().max(500000).default(""),
  featured_image: z.string().max(500).refine(v => !v || Boolean(safeBrandImage(v))).default(""),
  template: z.enum(["default", "full-width", "landing"]).default("default"),
  parent_id: z.number().int().positive().max(2147483647).nullable().optional(),
  meta_title: z.string().max(255).default(""),
  meta_description: z.string().max(500).default(""),
  focus_keyword: z.string().max(160).default(""),
  secondary_keywords: z.string().max(500).default(""),
  robots_meta: z.string().max(64).default("index,follow"),
  seo_options: seoEditorOptionsInput.optional(),
  og_title: z.string().max(255).default(""),
  og_description: z.string().max(500).default(""),
  og_image: z.string().max(500).refine(v => !v || Boolean(safeBrandImage(v))).default(""),
  status: z.enum(["published", "draft"]).default("published"),
  schema_type: z.enum(pageSchemaTypes).optional(),
  custom_schema_json: z.string().max(20000).optional(),
  faqs: z.array(contentFaqInput).max(40).optional(),
});

function pageParentError(error: unknown): string | undefined {
  if (!error || typeof error !== "object" || !("constraint" in error)) return;
  if (error.constraint === "pages_parent_fk") return "The selected parent page no longer exists.";
  if (error.constraint === "pages_parent_cycle") return "A page cannot be its own parent or belong to one of its descendants.";
}

const SettingsUpdateSchema = z.strictObject({
  site_title: z.string().min(1).max(255).optional(),
  site_description: z.string().max(500).optional(),
  favicon_url: z.string().trim().max(500).refine((value) => !value || Boolean(safeBrandImage(value)), "Invalid favicon image URL").optional(),
  logo_url: z.string().trim().max(500).refine((value) => !value || Boolean(safeBrandImage(value)), "Invalid logo image URL").optional(),
  dark_logo_url: z.string().trim().max(500).refine((value) => !value || Boolean(safeBrandImage(value)), "Invalid dark logo image URL").optional(),
  dark_favicon_url: z.string().trim().max(500).refine((value) => !value || Boolean(safeBrandImage(value)), "Invalid dark favicon image URL").optional(),
  custom_css: z.string().max(20000).optional(),
  blog_layout: z.enum(["list", "grid"]).optional(),
  show_sidebar: z.boolean().optional(),
  show_hero: z.boolean().optional(),
  show_editors_pick: z.boolean().optional(),
  homepage: homepageSchema.optional(),
  custom_head_code: z.string().max(5000).optional(),
  seo_robots_index: z.boolean().optional(),
  default_theme: z.enum(["light", "dark", "system"]).optional(),
  design_system: designSystemSchema.optional(),
  header_config: headerConfigSchema.optional(),
  footer_config: footerConfigSchema.optional(),
  social_links: socialLinksSchema.optional(),
  site_contact: siteContactSchema.optional(),
  contact_form_id: contactFormIdSchema.optional()
});

const CacheClearSchema = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("global") }),
  z.object({ scope: z.literal("post"), slug: z.string().min(1).max(255).regex(/^[a-z0-9-]+$/) })
]);

export async function adminRoutes(app: FastifyInstance, { scanner = scanUpload, newsletterSender }: { scanner?: UploadScanner; newsletterSender?: typeof sendActiveSiteEmail } = {}): Promise<void> {
  app.get("/api/admin/notification-counts", { preHandler: [authenticate] }, async (req, reply) => {
    const canViewSecurity = auditManagerRoles.includes(req.authUser?.role ?? "");
    const { rows } = await query<{ unreadForms: number; pendingComments: number; securityAlerts: number | null }>(
      `SELECT
        (SELECT COUNT(*)::int FROM form_submissions WHERE status = 'unread') AS "unreadForms",
        (SELECT COUNT(*)::int FROM comments WHERE status = 'pending') AS "pendingComments",
        CASE WHEN $1::boolean THEN (
          SELECT COUNT(*)::int FROM audit_logs a
          WHERE a.action = ANY($2::text[]) AND ${securityAlertWindowSql}
            AND NOT EXISTS (SELECT 1 FROM audit_log_archives ar WHERE ar.audit_log_id = a.id)
        ) END AS "securityAlerts"`,
      [canViewSecurity, securityAlertActions]
    );
    return reply.header("Cache-Control", "private, no-store").send(rows[0]);
  });

  app.get("/api/admin/overview", { preHandler: [authenticate] }, async (_req, reply) => {
    const [postsRes, pagesRes, catsRes, tagsRes, usersRes, commentsRes, subsRes, mediaRes, recentRes, mostViewedRes, activityRes, trafficRes, seoRes] = await Promise.all([
      query<{ total: number; published: number; drafts: number; scheduled: number }>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'published')::int AS published,
                COUNT(*) FILTER (WHERE status = 'draft')::int AS drafts,
                COUNT(*) FILTER (WHERE status = 'scheduled')::int AS scheduled
         FROM posts`
      ),
      query<{ total: number }>("SELECT COUNT(*)::int AS total FROM pages"),
      query<{ total: number }>("SELECT COUNT(*)::int AS total FROM categories"),
      query<{ total: number }>("SELECT COUNT(*)::int AS total FROM tags"),
      query<{ total: number }>("SELECT COUNT(*)::int AS total FROM users"),
      query<{ total: number; pending: number }>(
        `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'pending')::int AS pending FROM comments`
      ),
      query<{ total: number }>("SELECT COUNT(*)::int AS total FROM subscribers"),
      query<{ total: number }>("SELECT COUNT(*)::int AS total FROM media"),
      query(
        `SELECT p.id, p.title, p.slug, p.status, p.views_count, p.published_at, p.updated_at, c.name AS category_name
         FROM posts p LEFT JOIN categories c ON c.id = p.category_id
         ORDER BY p.updated_at DESC LIMIT 6`
      ),
      query(
        `SELECT p.id, p.title, p.slug, p.views_count, c.name AS category_name
         FROM posts p LEFT JOIN categories c ON c.id = p.category_id
         WHERE p.status = 'published'
         ORDER BY p.views_count DESC, p.id DESC LIMIT 5`
      ),
      query(
        `SELECT a.id, a.action, a.entity_type, a.entity_id, a.created_at, u.name AS user_name
         FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
         ORDER BY a.created_at DESC LIMIT 8`
      ),
      query<{ pageviews: number; visitors: number }>(
        `SELECT COUNT(*)::int AS pageviews, COUNT(DISTINCT NULLIF(session_id, ''))::int AS visitors
         FROM analytics_events WHERE created_at >= NOW() - INTERVAL '7 days'`
      ),
      query<{ total: number; missing_title: number; missing_description: number }>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE NULLIF(BTRIM(meta_title), '') IS NULL)::int AS missing_title,
                COUNT(*) FILTER (WHERE NULLIF(BTRIM(meta_description), '') IS NULL)::int AS missing_description
         FROM (
           SELECT meta_title, meta_description FROM posts WHERE status = 'published'
           UNION ALL
           SELECT meta_title, meta_description FROM pages WHERE status = 'published'
         ) AS published_content`
      )
    ]);

    return reply.send({
      kpis: {
        posts: postsRes.rows[0],
        pages: pagesRes.rows[0]?.total ?? 0,
        categories: catsRes.rows[0]?.total ?? 0,
        tags: tagsRes.rows[0]?.total ?? 0,
        users: usersRes.rows[0]?.total ?? 0,
        comments: commentsRes.rows[0],
        subscribers: subsRes.rows[0]?.total ?? 0,
        media: mediaRes.rows[0]?.total ?? 0,
        cacheVersion: await cache.getVersion(),
        redisConnected: cache.isRedisConnected()
      },
      recentPosts: recentRes.rows,
      mostViewedPosts: mostViewedRes.rows,
      recentActivity: activityRes.rows,
      traffic: trafficRes.rows[0],
      seo: seoRes.rows[0]
    });
  });

  app.get("/api/admin/media", { preHandler: [authenticate] }, async (req, reply) => {
    const parsed = MediaListSchema.safeParse(req.query);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid media filters." });
    const filters = parsed.data;
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (filters.type !== "all") {
      params.push(filters.type);
      clauses.push(libraryMediaType + " = $" + params.length);
    }
    if (filters.search) {
      params.push(filters.search);
      clauses.push("strpos(lower(concat_ws(' ', m.name, m.title, m.alt_text)), lower($" + params.length + ")) > 0");
    }
    if (filters.date) {
      params.push(filters.date);
      clauses.push("(m.created_at AT TIME ZONE 'UTC')::date = $" + params.length + "::date");
    }
    const where = clauses.length ? " WHERE " + clauses.join(" AND ") : "";
    const select = "SELECT " + libraryMediaFields + " FROM " + libraryMedia + where + " ORDER BY m.created_at DESC, m.id DESC";
    if (filters.page === undefined) return reply.send({ items: (await query(select, params)).rows });
    const count = await query<{ total: number }>("SELECT count(*)::int AS total FROM " + libraryMedia + where, params);
    const total = count.rows[0]?.total ?? 0;
    const pages = Math.max(1, Math.ceil(total / filters.limit));
    const page = Math.min(filters.page, pages);
    params.push(filters.limit, (page - 1) * filters.limit);
    const res = await query(select + " LIMIT $" + (params.length - 1) + " OFFSET $" + params.length, params);
    return reply.send({ items: res.rows, total, page, pages, limit: filters.limit });
  });

  app.get("/api/admin/media/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const id = mediaId.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(404).send({ error: "Media asset not found." });
    const res = await query("SELECT " + libraryMediaFields + " FROM " + libraryMedia + " WHERE m.id = $1", [id.data]);
    return res.rows[0] ? reply.send({ media: res.rows[0] }) : reply.code(404).send({ error: "Media asset not found." });
  });

  app.post("/api/admin/media/bulk-delete", { preHandler: [authenticate, requireRole(["admin", "editor", "author"])] }, async (req, reply) => {
    const parsed = z.strictObject({ ids: z.array(z.number().int().min(1).max(2147483647)).min(1).max(100) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Select up to 100 media items to delete." });
    const res = await query("DELETE FROM media WHERE id = ANY($1::int[]) RETURNING id", [[...new Set(parsed.data.ids)]]);
    return reply.send({ deleted: res.rowCount ?? 0 });
  });

  app.post("/api/admin/media", { preHandler: [authenticate] }, async (req, reply) => {
    const parsed = MediaCreateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid media payload" });
    const d = parsed.data;
    const res = await query(
      `INSERT INTO media (name, type, folder, size, url, alt_text) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [d.name, d.type, d.folder, d.size, d.url, d.alt_text]
    );
    if (d.type === "image") {
      await cache.bumpVersion();
      await invalidateNextCache({ scope: "media" });
    }
    return reply.code(201).send({ media: res.rows[0] });
  });

  app.post("/api/admin/media/upload", { preHandler: [authenticate, requireRole(["admin", "editor", "author"])], bodyLimit: 14_100_000 }, async (req, reply) => {
    const parsed = MediaUploadSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid file upload payload" });
    const match = /^data:([a-z0-9.+/-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(parsed.data.data_url);
    if (!match) return reply.code(400).send({ error: "Invalid file encoding" });
    const bytes = Buffer.from(match[2]!, "base64");
    if (bytes.toString("base64") !== match[2]) return reply.code(400).send({ error: "Invalid file encoding" });
    try {
      const { data_url: _data, ...details }=parsed.data;
      const media=await storeDatabaseMedia(details,match[1]!.toLowerCase(),bytes,req.authUser!.sub,scanner);
      return reply.code(201).send({media});
    } catch(error) {
      if(error instanceof UploadSecurityError || error instanceof CloudinaryError)return reply.code(error.status).send({error:error.message});
      throw error;
    }
  });

  const mediaAccess = { preHandler: [authenticate, requireRole(["admin", "editor", "author"])] };
  // Never issue public upload credentials before inspection. The chunked database
  // uploader preserves upload functionality and publishes only the scanned result.
  app.post("/api/admin/media/upload/token", mediaAccess, async (_req, reply) =>
    reply.code(410).send({ error: "Use the secure media uploader. Refresh the admin panel." }));
  app.post("/api/admin/media/upload/complete", mediaAccess, async (_req, reply) =>
    reply.code(410).send({ error: "Use the secure media uploader. Refresh the admin panel." }));

  app.patch("/api/admin/media/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = z.strictObject({
      alt_text: z.string().max(500).optional(),
      name: z.string().min(1).max(255).optional(),
      title: z.string().max(255).optional(),
      description: z.string().max(1000).optional(),
      caption: z.string().max(500).optional()
    }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid media update payload" });
    const d = parsed.data;
    const res = await query(
      `UPDATE media
       SET alt_text = COALESCE($1, alt_text),
           name = COALESCE($2, name),
           title = COALESCE($3, title),
           description = COALESCE($4, description),
           caption = COALESCE($5, caption)
       WHERE id = $6
       RETURNING *`,
      [d.alt_text ?? null, d.name ?? null, d.title ?? null, d.description ?? null, d.caption ?? null, Number(id)]
    );
    if (!res.rows[0]) return reply.code(404).send({ error: "Media asset not found" });
    if (d.alt_text !== undefined) {
      await cache.bumpVersion();
      await invalidateNextCache({ scope: "media" });
    }
    return reply.send({ media: res.rows[0] });
  });

  app.delete("/api/admin/media/:id", { preHandler: [authenticate, requireRole(["admin", "editor", "author"])] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = mediaId.safeParse(id);
    if (!parsed.success) return reply.code(404).send({ error: "Media asset not found." });
    await query("DELETE FROM media WHERE id = $1", [parsed.data]);
    return reply.send({ ok: true });
  });

  app.get("/api/admin/author-options", { preHandler: [authenticate, requireRole(["admin", "editor", "author", "contributor"])] }, async (_req, reply) => {
    const res = await query("SELECT u.id,u.name,u.role,u.avatar_url,u.bio,COUNT(p.id)::int AS post_count FROM users u LEFT JOIN posts p ON p.author_id=u.id AND p.status='published' WHERE u.status='active' AND u.role <> 'subscriber' GROUP BY u.id ORDER BY u.name,u.id");
    return reply.send({ items: res.rows });
  });

  app.get("/api/admin/users", { preHandler: [authenticate, requireRole(["admin"])] }, async (_req, reply) => {
    const res = await query(`
      SELECT u.id,u.name,u.email,u.role,u.status,u.avatar_url,u.bio,u.created_at, COUNT(p.id)::int AS post_count
      FROM users u LEFT JOIN posts p ON p.author_id=u.id GROUP BY u.id ORDER BY u.id
    `);
    return reply.header("Cache-Control", "private, no-store").send({ items: res.rows });
  });

  const userRoles = z.enum(accountRoles);
  const userDetails = z.strictObject({
    name: z.string().trim().min(2).max(120), email: z.string().trim().email().max(255),
    password: z.string().min(6).max(128).optional(), allowMediumPassword: z.boolean().default(false), role: userRoles,
    status: z.enum(["active", "inactive"]).default("active"),
    avatar_url: z.string().max(500).optional(), bio: z.string().max(1000).default("")
  });
  type UserChange = z.infer<typeof userDetails>;
  const accountId = z.coerce.number().int().positive().max(2147483647);

  async function assignedContent(userId: number, db: Pick<typeof pool, "query"> = pool) {
    const { rows: [content] } = await db.query<{ posts: number; pages: number; editorPosts: number; authorPosts: number }>(
      `SELECT count(*)::int AS posts,
              (SELECT count(*)::int FROM pages WHERE author_id = $1) AS pages,
              (count(*) FILTER (WHERE status NOT IN ('draft', 'pending', 'published')
               OR is_featured OR is_editors_pick OR is_trending
               OR COALESCE(custom_schema_json, '') <> ''))::int AS "editorPosts",
              (count(*) FILTER (WHERE status = 'published'))::int AS "authorPosts"
       FROM posts WHERE author_id = $1`,
      [userId]
    );
    return content!;
  }

  function recipientRoles(content: Awaited<ReturnType<typeof assignedContent>>) {
    if (content.pages || content.editorPosts) return ["admin", "editor"];
    if (content.authorPosts) return ["admin", "editor", "author"];
    return ["admin", "editor", "author", "contributor"];
  }

  async function writeAccount(actorId: number, device: ReturnType<typeof collectSecurityDevice>, action: "create" | "update" | "delete", id?: number, data?: UserChange, transferTo?: number) {
    const hash = data?.password ? await hashPasswordAsync(data.password) : null;
    const client = await pool.connect();
    const fail = async (status: number, error: string) => {
      await client.query("ROLLBACK");
      return { status, body: { error } };
    };
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(641082475)");
      const actor = (await client.query("SELECT role,status FROM users WHERE id=$1", [actorId])).rows[0];
      if (!actor || actor.status !== "active" || actor.role !== "admin") {
        return await fail(403, "Insufficient permissions.");
      }
      const target = id ? (await client.query("SELECT id,role,status FROM users WHERE id=$1 FOR UPDATE", [id])).rows[0] : null;
      if (id && !target) return await fail(404, "User not found.");
      if (id === actorId && (action === "delete" || data?.status !== "active" || data?.role !== actor.role)) {
        return await fail(400, "You cannot disable, delete or change the role of your own account.");
      }
      const fields = "id, name, email, role, status, avatar_url, bio, created_at";
      let result: ({id:number} & Record<string,unknown>) | undefined;
      let transferred = { posts: 0, pages: 0 };
      if (action === "create" && data && hash) {
        result = (await client.query(
          "INSERT INTO users(name,email,password_hash,role,status,avatar_url,bio) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING " + fields,
          [data.name, data.email.toLowerCase(), hash, data.role, data.status, data.avatar_url ?? "", data.bio]
        )).rows[0];
      } else if (action === "update" && data && id) {
        result = (await client.query(
          "UPDATE users SET name=$1,email=$2,role=$3,status=$4,avatar_url=COALESCE($5,avatar_url),bio=$6,password_hash=COALESCE($7,password_hash),updated_at=NOW() WHERE id=$8 RETURNING " + fields,
          [data.name,data.email.toLowerCase(),data.role,data.status,data.avatar_url ?? null,data.bio,hash,id]
        )).rows[0];
        if (hash || data.role !== target?.role || data.status !== target?.status) {
          await client.query("UPDATE refresh_tokens SET revoked_at=NOW() WHERE user_id=$1 AND revoked_at IS NULL", [id]);
        }
      } else if (action === "delete" && id) {
        const content = await assignedContent(id, client);
        if ((content.posts || content.pages) && transferTo === undefined) {
          return await fail(409, "Choose a user to receive the assigned posts and pages before deleting this account.");
        }
        if (transferTo !== undefined) {
          const { rows: [recipient] } = await client.query<{ role: string; status: string }>(
            "SELECT role,status FROM users WHERE id=$1 AND id<>$2 FOR UPDATE", [transferTo, id]
          );
          if (!recipient || recipient.status !== "active" || !recipientRoles(content).includes(recipient.role)) {
            return await fail(400, "Choose a different active user who can manage this content.");
          }
          const posts = await client.query("UPDATE posts SET author_id=$1 WHERE author_id=$2", [transferTo, id]);
          const pages = await client.query("UPDATE pages SET author_id=$1 WHERE author_id=$2", [transferTo, id]);
          transferred = { posts: posts.rowCount ?? 0, pages: pages.rowCount ?? 0 };
        }
        await client.query("DELETE FROM users WHERE id=$1", [id]);
      } else {
        return await fail(400, "Invalid account change.");
      }
      const securityContext=JSON.stringify(publicSecurityContext({...device.context,status:"success"}));
      const auditAccount=async(event:string,details:object={})=>client.query(
        "INSERT INTO audit_logs(user_id,action,entity_type,entity_id,ip_address,details,security_context) VALUES($1,$2,'user',$3,$4,$5::jsonb,$6::jsonb)",
        [actorId,event,String(result?.id??id),device.ipAddress||"",JSON.stringify(details),securityContext]
      );
      await auditAccount("user."+action,transferTo===undefined?{}:{transfer_to_user_id:transferTo,transferred});
      // Audit administrator-initiated credential changes atomically without recording passwords or hashes.
      if (action==="update" && data && id && target) {
        if (hash) await auditAccount("user.password_change");
        if (data.role!==target.role) await auditAccount("user.role_change",{from:target.role,to:data.role});
        if (data.status!==target.status) await auditAccount("user.status_change",{from:target.status,to:data.status});
      }
      await client.query("COMMIT");
      return { status: action === "create" ? 201 : 200, body: result ? { user: result } : { ok: true, transferred } };
    } catch (error) {
      await client.query("ROLLBACK");
      if (error && typeof error === "object" && "code" in error && error.code === "23505") {
        return { status: 409, body: { error: "An account already uses that email address." } };
      }
      throw error;
    } finally { client.release(); }
  }

  const manageAccounts = { preHandler: [authenticate, requireRole(["admin"])] };
  app.get("/api/admin/users/:id/delete-preview", manageAccounts, async (req, reply) => {
    const id = accountId.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: "Invalid user ID" });
    if (id.data === Number(req.authUser?.sub)) return reply.code(400).send({ error: "You cannot delete your own account." });
    if (!(await query("SELECT 1 FROM users WHERE id=$1", [id.data])).rowCount) {
      return reply.code(404).send({ error: "User not found." });
    }
    const content = await assignedContent(id.data);
    const recipients = (content.posts || content.pages) ? (await query(
      "SELECT id,name,role FROM users WHERE id<>$1 AND status='active' AND role=ANY($2::text[]) ORDER BY name,id",
      [id.data, recipientRoles(content)]
    )).rows : [];
    return reply.header("Cache-Control", "private, no-store").send({ posts: content.posts, pages: content.pages, recipients });
  });
  app.post("/api/admin/users", manageAccounts, async (req, reply) => {
    const parsed = userDetails.extend({ role: userRoles.default("author"), password: z.string().min(6).max(128) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid user input" });
    if (!canSaveNewPassword(parsed.data.password, parsed.data.allowMediumPassword)) return reply.code(400).send({error:passwordStrength(parsed.data.password)==="Medium"?"Explicitly allow a Medium password before saving.":"Choose a stronger password."});
    const result = await writeAccount(Number(req.authUser?.sub), collectSecurityDevice(req), "create", undefined, parsed.data);
    return reply.code(result.status).send(result.body);
  });
  app.put("/api/admin/users/:id", manageAccounts, async (req, reply) => {
    const id = accountId.safeParse((req.params as { id: string }).id);
    const parsed = userDetails.safeParse(req.body);
    if (!parsed.success || !id.success) return reply.code(400).send({ error: "Invalid user update input" });
    if (parsed.data.password !== undefined && !canSaveNewPassword(parsed.data.password, parsed.data.allowMediumPassword)) return reply.code(400).send({error:passwordStrength(parsed.data.password)==="Medium"?"Explicitly allow a Medium password before saving.":"Choose a stronger password."});
    const result = await writeAccount(Number(req.authUser?.sub), collectSecurityDevice(req), "update", id.data, parsed.data);
    return reply.code(result.status).send(result.body);
  });
  app.delete("/api/admin/users/:id", manageAccounts, async (req, reply) => {
    const id = accountId.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: "Invalid user ID" });
    const input = z.strictObject({ transfer_to_user_id: accountId.optional() }).safeParse(req.body ?? {});
    if (!input.success) return reply.code(400).send({ error: "Invalid transfer recipient." });
    const result = await writeAccount(Number(req.authUser?.sub), collectSecurityDevice(req), "delete", id.data, undefined, input.data.transfer_to_user_id);
    if (result.status === 200) {
      await cache.bumpVersion();
      await invalidateNextCache({ scope: "global" });
    }
    return reply.code(result.status).send(result.body);
  });

  app.get("/api/admin/subscribers", { preHandler: [authenticate] }, async (_req, reply) => {
    const res = await query("SELECT * FROM subscribers ORDER BY created_at DESC");
    return reply.send({ items: res.rows });
  });

  app.post("/api/admin/subscribers", { preHandler: [authenticate] }, async (req, reply) => {
    const parsed = z.strictObject({
      email: z.string().email().max(255),
      group_name: z.string().max(80).default("General"), consent: z.boolean().default(false)
    }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Valid email required" });
    const res = await query(
      `INSERT INTO subscribers (email, group_name, status, newsletter_consent_at)
       VALUES ($1, $2, 'active', CASE WHEN $3::boolean THEN now() ELSE NULL END)
       ON CONFLICT (email) DO UPDATE SET group_name = EXCLUDED.group_name,
         status = CASE WHEN $3::boolean THEN 'active' ELSE subscribers.status END,
         newsletter_consent_at = CASE WHEN $3::boolean THEN now() ELSE subscribers.newsletter_consent_at END
       RETURNING *`,
      [parsed.data.email.toLowerCase().trim(), parsed.data.group_name.trim() || "General",parsed.data.consent]
    );
    return reply.code(201).send({ subscriber: res.rows[0] });
  });

  app.patch("/api/admin/subscribers/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed=z.strictObject({status:z.enum(["active","unsubscribed"]),consent:z.boolean().optional()}).safeParse(req.body);
    if(!parsed.success)return reply.code(400).send({error:"Invalid subscriber status."});
    const status=parsed.data.status, consent=parsed.data.consent===true;
    const res = await query(`UPDATE subscribers SET status=$1,newsletter_consent_at=CASE WHEN $1='unsubscribed' THEN NULL WHEN $3::boolean THEN now() ELSE newsletter_consent_at END WHERE id=$2 RETURNING *`, [status, Number(id),consent]);
    if (!res.rows[0]) return reply.code(404).send({ error: "Subscriber not found" });
    return reply.send({ subscriber: res.rows[0] });
  });

  app.get("/api/admin/subscribers/export", { preHandler: [authenticate] }, async (_req, reply) => {
    const res = await query<{ email: string; group_name: string; status: string; created_at: string }>(
      "SELECT email, group_name, status, created_at FROM subscribers ORDER BY created_at DESC"
    );
    const lines = [
      "email,group_name,status,created_at",
      ...res.rows.map((r) => [r.email, r.group_name, r.status, r.created_at].map(escapeCsvCell).join(","))
    ];
    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("Content-Disposition", 'attachment; filename="subscribers.csv"');
    return reply.send(lines.join("\n"));
  });

  app.delete("/api/admin/subscribers/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    await query("DELETE FROM subscribers WHERE id = $1", [Number(id)]);
    return reply.send({ ok: true });
  });

  app.get("/api/admin/newsletter/campaigns", { preHandler: [authenticate,requireRole(["admin"])] }, async (_req, reply) => {
    return reply.header("Cache-Control","private, no-store").send(await campaignList());
  });

  app.post("/api/admin/newsletter/campaigns", { preHandler: [authenticate,requireRole(["admin"])] }, async (req, reply) => {
    const parsed = z.strictObject({
      subject: z.string().trim().min(2).max(255).refine(v=>!/[\r\n]/.test(v),"Invalid subject"),
      template_name: z.string().max(80).default("announcement"),
      content_html: z.string().min(1).max(50000)
    }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid campaign payload" });
    const content = cleanCampaignHtml(parsed.data.content_html);
    if (!content.trim()) return reply.code(400).send({error:"Enter safe email content."});
    const res = await query(
      `INSERT INTO newsletter_campaigns (subject, template_name, content_html, status)
       VALUES ($1, $2, $3, 'draft') RETURNING *`,
      [parsed.data.subject, parsed.data.template_name, content]
    );
    return reply.code(201).send({ campaign: res.rows[0] });
  });

  const campaignError=(e:unknown,reply:import("fastify").FastifyReply)=>{
    if(e instanceof CampaignProblem)return reply.code(e.statusCode).send({error:e.message});
    return reply.code(503).send({error:"Newsletter delivery is temporarily unavailable."});
  };
  app.post("/api/admin/newsletter/campaigns/:id/send", { preHandler: [authenticate,requireRole(["admin"])],config:{rateLimit:{max:5,timeWindow:"1 minute"}} }, async (req, reply) => {
    const campaignId=mediaId.safeParse((req.params as {id:string}).id);
    const body=z.strictObject({confirm:z.literal(true),expectedRecipients:z.number().int().min(1).max(maxCampaignRecipients)}).safeParse(req.body);
    if(!campaignId.success)return reply.code(404).send({error:"Campaign not found."});
    if(!body.success)return reply.code(409).send({error:"Confirm the exact eligible audience before sending."});
    try{return reply.code(202).send(await queueCampaign(campaignId.data,body.data.expectedRecipients));}
    catch(e){return campaignError(e,reply);}
  });
  app.post("/api/admin/newsletter/campaigns/:id/test", { preHandler:[authenticate,requireRole(["admin"])],config:{rateLimit:{max:5,timeWindow:"1 minute"}} },async(req,reply)=>{
    const id=mediaId.safeParse((req.params as {id:string}).id);
    const input=z.strictObject({email:z.email().max(254)}).safeParse(req.body);
    if(!id.success||!input.success)return reply.code(400).send({error:"Valid campaign and test subscriber required."});
    try{const jobId=await queueCampaignTest(id.data,input.data.email);
      await drainNewsletterCampaigns(newsletterSender,{campaignId:id.data,testJobId:jobId},1);
      const status=await campaignTestStatus(jobId,id.data);
      return reply.code(status==="accepted"?200:202).send({status,jobId});}
    catch(e){return campaignError(e,reply);}
  });
  app.post("/api/admin/newsletter/campaigns/:id/process",{preHandler:[authenticate,requireRole(["admin"])],config:{rateLimit:{max:20,timeWindow:"1 minute"}}},async(req,reply)=>{
    const id=mediaId.safeParse((req.params as {id:string}).id);
    const input=z.strictObject({testJobId:z.uuid().optional()}).safeParse(req.body??{});
    if(!id.success||!input.success)return reply.code(400).send({error:"Invalid campaign processing request."});
    try{
      if(input.data.testJobId){
        if(!await campaignTestStatus(input.data.testJobId,id.data))return reply.code(404).send({error:"Test not found."});
        const counts=await drainNewsletterCampaigns(newsletterSender,{campaignId:id.data,testJobId:input.data.testJobId},1);
        return reply.send({counts,status:await campaignTestStatus(input.data.testJobId,id.data)});
      }
      return reply.send({counts:await drainNewsletterCampaigns(newsletterSender,{campaignId:id.data},1)});
    }catch(e){return campaignError(e,reply);}
  });
  app.delete("/api/admin/newsletter/campaigns/:id", { preHandler: [authenticate,requireRole(["admin"])] }, async (req, reply) => {
    const id=mediaId.safeParse((req.params as {id:string}).id);
    if(!id.success)return reply.code(404).send({error:"Campaign not found."});
    const r=await query("DELETE FROM newsletter_campaigns c WHERE id=$1 AND status='draft' AND NOT EXISTS (SELECT 1 FROM newsletter_campaign_jobs j WHERE j.campaign_id=c.id AND j.status IN ('queued','sending','deferred')) RETURNING id",[id.data]);
    if(!r.rowCount)return reply.code(409).send({error:"Only inactive drafts can be deleted; sent campaign history is retained."});
    return reply.send({ ok: true });
  });

  app.get("/api/admin/analytics", { preHandler: [authenticate] }, async (req, reply) => {
    const range = (req.query as { range?: string })?.range || "weekly";
    const intervalSql =
      range === "daily" ? "1 day" : range === "monthly" ? "30 days" : "7 days";

    const [totalsRes, sourcesRes, devicesRes, topPostsRes, topCatsRes, seriesRes, engagementRes] = await Promise.all([
      query<{ pageviews: string; visitors: string }>(
        `SELECT COUNT(*)::text AS pageviews,
                COUNT(DISTINCT NULLIF(session_id, ''))::text AS visitors
         FROM analytics_events
         WHERE created_at >= NOW() - $1::interval`,
        [intervalSql]
      ),
      query<{ source: string; count: string }>(
        `SELECT COALESCE(NULLIF(SPLIT_PART(REPLACE(REPLACE(referrer, 'https://', ''), 'http://', ''), '/', 1), ''), 'Direct') AS source,
                COUNT(*)::text AS count
         FROM analytics_events
         WHERE created_at >= NOW() - $1::interval
         GROUP BY 1
         ORDER BY COUNT(*) DESC
         LIMIT 8`,
        [intervalSql]
      ),
      query<{ device_type: string; count: string }>(
        `SELECT device_type, COUNT(*)::text AS count
         FROM analytics_events
         WHERE created_at >= NOW() - $1::interval
         GROUP BY device_type
         ORDER BY COUNT(*) DESC`,
        [intervalSql]
      ),
      query(
        `SELECT p.id, p.title, p.slug, p.views_count, c.name AS category_name
         FROM posts p
         LEFT JOIN categories c ON c.id = p.category_id
         WHERE p.status = 'published'
         ORDER BY p.views_count DESC, p.published_at DESC NULLS LAST
         LIMIT 8`
      ),
      query(
        `SELECT c.name, c.slug, COALESCE(SUM(p.views_count), 0)::int AS total_views, COUNT(p.id)::int AS post_count
         FROM categories c
         LEFT JOIN posts p ON p.category_id = c.id AND p.status = 'published'
         GROUP BY c.id
         ORDER BY total_views DESC
         LIMIT 8`
      ),
      query<{ day: string; views: string }>(
        `SELECT TO_CHAR(DATE_TRUNC('day', created_at), 'Mon DD') AS day, COUNT(*)::text AS views
         FROM analytics_events
         WHERE created_at >= NOW() - $1::interval
         GROUP BY DATE_TRUNC('day', created_at)
         ORDER BY DATE_TRUNC('day', created_at) ASC`,
        [intervalSql]
      ),
      query<{ comments: string; subscribers: string; total_post_views: string }>(
        `SELECT
           (SELECT COUNT(*)::text FROM comments WHERE status = 'approved') AS comments,
           (SELECT COUNT(*)::text FROM subscribers WHERE status = 'active') AS subscribers,
           (SELECT COALESCE(SUM(views_count), 0)::text FROM posts WHERE status = 'published') AS total_post_views`
      )
    ]);

    return reply.send({
      range,
      pageviews: Number(totalsRes.rows[0]?.pageviews ?? 0),
      visitors: Number(totalsRes.rows[0]?.visitors ?? 0),
      totalPostViews: Number(engagementRes.rows[0]?.total_post_views ?? 0),
      approvedComments: Number(engagementRes.rows[0]?.comments ?? 0),
      activeSubscribers: Number(engagementRes.rows[0]?.subscribers ?? 0),
      sources: sourcesRes.rows.map((r) => ({ source: r.source, count: Number(r.count) })),
      devices: devicesRes.rows.map((r) => ({ device: r.device_type, count: Number(r.count) })),
      topPosts: topPostsRes.rows,
      popularCategories: topCatsRes.rows,
      series: seriesRes.rows.map((r) => ({ day: r.day, views: Number(r.views) }))
    });
  });

  app.get("/api/admin/contact-messages", { preHandler: [authenticate] }, async (_req, reply) => {
    const res = await query("SELECT * FROM contact_messages ORDER BY created_at DESC");
    return reply.send({ items: res.rows });
  });

  app.delete("/api/admin/contact-messages/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    await query("DELETE FROM contact_messages WHERE id = $1", [Number(id)]);
    return reply.send({ ok: true });
  });

  app.get("/api/admin/pages", { preHandler: [authenticate] }, async (_req, reply) => {
    const res = await query("SELECT p.*, (SELECT m.alt_text FROM media m WHERE m.url = p.featured_image ORDER BY m.id DESC LIMIT 1) AS featured_image_alt FROM pages p ORDER BY p.id ASC");
    return reply.send({ items: res.rows });
  });

  app.post("/api/admin/pages", { preHandler: [authenticate] }, async (req, reply) => {
    const parsed = PageUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return reply.code(400).send({ error: "Invalid page: " + issue?.path.join(".") + " - " + issue?.message });
    }
    const d = parsed.data;
    const redirectError = seoRedirectProblem(d.seo_options?.redirect, "/" + d.slug, env.NEXT_PUBLIC_SITE_URL);
    if (redirectError) return reply.code(400).send({ error: redirectError });
    const schemaError = customSchemaProblem(d.custom_schema_json ?? "", "page");
    if (schemaError) {
      await recordSchemaRejection(req, "schema_page", "new", schemaError);
      return reply.code(400).send({ error: "Custom JSON-LD: " + schemaError });
    }
    const cleanHtml = sanitizeBlogHtml(d.content_html);
    const res = await query(
      `INSERT INTO pages (
         title, slug, content_html, featured_image, template,
         meta_title, meta_description, focus_keyword, secondary_keywords,
         robots_meta, og_title, og_description, og_image, status, parent_id, schema_type, custom_schema_json, faqs, author_id, seo_options
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19,$20::jsonb) RETURNING *`,
      [
        d.title, d.slug, cleanHtml, d.featured_image, d.template,
        d.meta_title || d.title, d.meta_description, d.focus_keyword, d.secondary_keywords,
        d.robots_meta, d.og_title, d.og_description, d.og_image, d.status, d.parent_id ?? null,
        d.schema_type ?? "Automatic", d.custom_schema_json ?? "", JSON.stringify(d.faqs ?? []), Number(req.authUser?.sub), JSON.stringify(d.seo_options ?? {})
      ]
    ).catch((error: unknown) => {
      const reason = pageParentError(error);
      if (reason) return { error: reason } as const;
      throw error;
    });
    if ("error" in res) return reply.code(400).send({ error: res.error });
    await cache.bumpVersion();
    await invalidateNextCache({ scope: "page", slug: d.slug });
    return reply.code(201).send({ page: res.rows[0] });
  });

  app.put("/api/admin/pages/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = PageUpsertSchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return reply.code(400).send({ error: "Invalid page: " + issue?.path.join(".") + " - " + issue?.message });
    }
    const d = parsed.data;
    const redirectError = seoRedirectProblem(d.seo_options?.redirect, "/" + d.slug, env.NEXT_PUBLIC_SITE_URL);
    if (redirectError) return reply.code(400).send({ error: redirectError });
    const schemaError = customSchemaProblem(d.custom_schema_json ?? "", "page");
    if (schemaError) {
      const existing = await query<{ custom_schema_json: string }>("SELECT custom_schema_json FROM pages WHERE id=$1", [Number(id)]);
      if (existing.rows[0]?.custom_schema_json !== d.custom_schema_json) {
        await recordSchemaRejection(req, "schema_page", id, schemaError);
        return reply.code(400).send({ error: "Custom JSON-LD: " + schemaError });
      }
    }
    const cleanHtml = sanitizeBlogHtml(d.content_html);
    const res = await query(
      `WITH previous AS (
         SELECT id AS page_id, title AS prior_title, content_html AS prior_content_html FROM pages WHERE id = $15 FOR UPDATE
       ), updated AS (
       UPDATE pages SET
         title = $1, slug = $2, content_html = $3, featured_image = $4, template = $5,
         meta_title = $6, meta_description = $7, focus_keyword = $8, secondary_keywords = $9,
         robots_meta = $10, og_title = $11, og_description = $12, og_image = $13,
         status = $14, updated_at = NOW(),
         parent_id = CASE WHEN $17::boolean THEN $16::integer ELSE parent_id END,
         schema_type = COALESCE($18::varchar, schema_type), custom_schema_json = COALESCE($19::text, custom_schema_json),
         faqs = COALESCE($20::jsonb, faqs), seo_options = seo_options || COALESCE($21::jsonb, '{}'::jsonb)
       FROM previous WHERE pages.id = previous.page_id RETURNING pages.*
       ), recorded AS (
         INSERT INTO page_revisions (page_id, author_id, author_name, title, content_html)
         SELECT previous.page_id, $22, $23, prior_title, prior_content_html
         FROM previous JOIN updated ON updated.id = previous.page_id
         WHERE (prior_title, prior_content_html) IS DISTINCT FROM (updated.title, updated.content_html)
       ) SELECT * FROM updated`,
      [
        d.title, d.slug, cleanHtml, d.featured_image, d.template,
        d.meta_title || d.title, d.meta_description, d.focus_keyword, d.secondary_keywords,
        d.robots_meta, d.og_title, d.og_description, d.og_image, d.status, Number(id),
        d.parent_id ?? null, d.parent_id !== undefined, d.schema_type ?? null,
        d.custom_schema_json ?? null, d.faqs === undefined ? null : JSON.stringify(d.faqs), JSON.stringify(d.seo_options ?? {}),
        Number(req.authUser!.sub), req.authUser!.name
      ]
    ).catch((error: unknown) => {
      const reason = pageParentError(error);
      if (reason) return { error: reason } as const;
      throw error;
    });
    if ("error" in res) return reply.code(400).send({ error: res.error });
    if (!res.rows[0]) return reply.code(404).send({ error: "Page not found" });
    await cache.bumpVersion();
    await invalidateNextCache({ scope: "page", slug: d.slug });
    return reply.send({ page: res.rows[0] });
  });

  // Record previous title/content only; never change SEO, URL, template or publishing status when restoring.
  app.get("/api/admin/pages/:id/revisions", { preHandler: [authenticate] }, async (req, reply) => {
    const id = mediaId.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: "Invalid page ID" });
    const res = await query(
      "SELECT id, page_id, author_name, title, content_html, created_at FROM page_revisions WHERE page_id=$1 ORDER BY id DESC LIMIT 30",
      [id.data]
    );
    return reply.send({ items: res.rows });
  });

  app.post("/api/admin/pages/:id/revisions/:revId/restore", { preHandler: [authenticate] }, async (req, reply) => {
    const params = z.object({ id: mediaId, revId: mediaId }).safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid revision ID" });
    const { id, revId } = params.data;
    const revision = await query<{ title: string; content_html: string }>(
      "SELECT title, content_html FROM page_revisions WHERE id=$1 AND page_id=$2", [revId, id]
    );
    if (!revision.rows[0]) return reply.code(404).send({ error: "Revision not found" });
    const { title, content_html } = revision.rows[0];
    const result = await query<{ title: string; content_html: string; slug: string }>(
      `WITH previous AS (
         SELECT id AS page_id, title AS prior_title, content_html AS prior_content_html FROM pages WHERE id=$1 FOR UPDATE
       ), updated AS (
         UPDATE pages SET title=$2, content_html=$3, updated_at=NOW()
         FROM previous WHERE pages.id=previous.page_id RETURNING pages.id, pages.title, pages.content_html, pages.slug
       ), recorded AS (
         INSERT INTO page_revisions (page_id, author_id, author_name, title, content_html)
         SELECT previous.page_id, $4, $5, prior_title, prior_content_html
         FROM previous JOIN updated ON updated.id=previous.page_id
         WHERE (prior_title, prior_content_html) IS DISTINCT FROM (updated.title, updated.content_html)
       ) SELECT * FROM updated`,
      [id, title, sanitizeBlogHtml(content_html), Number(req.authUser!.sub), req.authUser!.name]
    );
    const page = result.rows[0];
    if (!page) return reply.code(404).send({ error: "Page not found" });
    await cache.bumpVersion();
    await invalidateNextCache({ scope: "page", slug: page.slug });
    return reply.send({ page });
  });

  app.delete("/api/admin/pages/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    await query("DELETE FROM pages WHERE id = $1", [Number(id)]);
    await cache.bumpVersion();
    await invalidateNextCache({ scope: "global" });
    return reply.send({ ok: true });
  });

  app.get("/api/admin/settings", { preHandler: [authenticate] }, async (_req, reply) => {
    const res = await query<{ key: string; value: unknown; is_encrypted: boolean }>(
      "SELECT key, value, is_encrypted FROM settings WHERE key NOT IN ('contact_smtp_config', 'footer_instagram_connection', 'contentflow_email_profiles', 'ai_api_key', 'form_email_template')"
    );
    const out: Record<string, unknown> = {};
    for (const row of res.rows) {
      out[row.key] = row.is_encrypted ? "••••••••" : row.value;
    }
    return reply.send({ settings: out });
  });

  app.put(
    "/api/admin/settings",
    { preHandler: [authenticate, requireRole(["admin", "editor"])] },
    async (req, reply) => {
      const parsed = SettingsUpdateSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid settings payload" });
      const d = parsed.data;
      if (typeof d.contact_form_id === "number") {
        const published = await query("SELECT id FROM forms WHERE id = $1 AND status = 'published' LIMIT 1", [d.contact_form_id]);
        if (!published.rows[0]) return reply.code(400).send({ error: "Select a published form." });
      }

      const entries: Array<{ key: string; value: unknown; encrypted: boolean }> = [];
      if (d.contact_form_id !== undefined) entries.push({ key: contactFormSettingKey, value: d.contact_form_id, encrypted: false });
      if (d.site_title !== undefined) entries.push({ key: "site_title", value: d.site_title, encrypted: false });
      if (d.site_description !== undefined)
        entries.push({ key: "site_description", value: d.site_description, encrypted: false });
      for (const key of ["favicon_url", "logo_url", "dark_favicon_url", "dark_logo_url"] as const) {
        if (d[key] !== undefined) entries.push({ key, value: d[key], encrypted: false });
      }
      for (const key of ["blog_layout", "show_sidebar", "show_hero", "show_editors_pick", "homepage"] as const) {
        if (d[key] !== undefined) entries.push({ key, value: d[key], encrypted: false });
      }
      if (d.seo_robots_index !== undefined)
        entries.push({ key: "seo_robots_index", value: d.seo_robots_index, encrypted: false });
      if (d.default_theme !== undefined)
        entries.push({ key: "default_theme", value: d.default_theme, encrypted: false });
      if (d.design_system !== undefined)
        entries.push({ key: "design_system", value: d.design_system, encrypted: false });
      if (d.header_config !== undefined)
        entries.push({ key: "header_config", value: d.header_config, encrypted: false });
      if (d.footer_config !== undefined)
        entries.push({ key: "footer_config", value: d.footer_config, encrypted: false });
      if (d.social_links !== undefined)
        entries.push({ key: "social_links", value: d.social_links, encrypted: false });
      if (d.site_contact !== undefined)
        entries.push({ key: "site_contact", value: d.site_contact, encrypted: false });
      if (d.custom_css !== undefined) {
        const role = req.authUser?.role;
        if (role === "admin") {
          entries.push({ key: "custom_css", value: d.custom_css, encrypted: false });
        } else {
          const currentCss = await query<{ value: unknown }>("SELECT value FROM settings WHERE key = 'custom_css'");
          const saved = currentCss.rows[0]?.value;
          if (d.custom_css !== (typeof saved === "string" ? saved : "")) {
            return reply.code(403).send({ error: "Only administrators can change Custom CSS." });
          }
        }
      }
      if (d.custom_head_code !== undefined)
        entries.push({ key: "custom_head_code", value: sanitizeHeadSnippet(d.custom_head_code), encrypted: false });

      for (const e of entries) {
        await query(
          `INSERT INTO settings (key, value, is_encrypted, updated_at)
           VALUES ($1, $2::jsonb, $3, NOW())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, is_encrypted = EXCLUDED.is_encrypted, updated_at = NOW()`,
          [e.key, JSON.stringify(e.value), e.encrypted]
        );
      }

      await cache.bumpVersion();
      await invalidateNextCache({ scope: "global" });
      return reply.send({ ok: true });
    }
  );

  app.get("/api/admin/audit-logs", { preHandler: [authenticate] }, async (req, reply) => {
    const canManage=auditManagerRoles.includes(req.authUser?.role??"");
    const res = await query<Record<string,unknown>>(
      `SELECT a.id,a.user_id,a.action,a.entity_type,a.entity_id,a.created_at,
              CASE WHEN $1::boolean THEN a.details ELSE '{}'::jsonb END AS details,
              CASE WHEN $1::boolean THEN a.ip_address ELSE '' END AS ip_address,
              CASE WHEN $1::boolean AND a.created_at >= NOW()-INTERVAL '90 days' THEN a.security_context ELSE '{}'::jsonb END AS security_context,
              u.name AS user_name,CASE WHEN $1::boolean THEN u.email ELSE NULL END AS user_email
       FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
       ORDER BY a.created_at DESC LIMIT 100`,[canManage]
    );
    return reply.header("Cache-Control","private, no-store").send({ items: res.rows.map(row=>redactAuditRow(row,canManage)) });
  });

  app.post("/api/admin/cache/clear", { preHandler: [authenticate] }, async (req, reply) => {
    const parsed = CacheClearSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid cache clear request" });

    if (parsed.data.scope === "post") await cache.bumpPostVersion(parsed.data.slug);
    const nextVersion = parsed.data.scope === "global" ? await cache.bumpVersion() : await cache.getVersion();
    const frontendRefreshed = await invalidateNextCache(parsed.data);
    const device=collectSecurityDevice(req);

    await query(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address,security_context)
       VALUES ($1, 'cache.clear', 'cache', $2, $3::jsonb, $4,$5::jsonb)`,
      [
        Number(req.authUser?.sub ?? 1),
        parsed.data.scope === "post" ? parsed.data.slug : "global",
        JSON.stringify({ ...parsed.data, frontendRefreshed }),
        device.ipAddress||"",JSON.stringify(publicSecurityContext({...device.context,status:frontendRefreshed?"success":"failed"}))
      ]
    );

    const result = { ok: frontendRefreshed, cacheVersion: nextVersion, scope: parsed.data.scope, frontendRefreshed };
    if (!frontendRefreshed) return reply.code(502).send({ ...result, error: "Backend cache cleared, but the frontend refresh failed. Please retry." });
    return reply.send(result);
  });
}
