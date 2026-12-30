import type { FastifyInstance } from "fastify";
import { DomUtils, parseDocument } from "htmlparser2";
import type { PoolClient } from "pg";
import sanitizeHtml from "sanitize-html";
import { z } from "zod";
import { pool } from "../db/pool.js";
import { authenticate, requireRole } from "../plugins/auth.js";
import { refreshPublicContent } from "../utils/revalidate.js";
import { sanitizeBlogHtml } from "../utils/sanitize.js";

const term = z.object({
  name: z.string().trim().min(1).max(100),
  slug: z.string().max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
});
const imageUrl = z.string().max(2000).refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password && url.href.length <= 2000;
});
const image = z.object({
  url: imageUrl,
  name: z.string().trim().min(1).max(255),
  alt_text: z.string().max(255)
});
const importRequest = z.object({
  publish: z.boolean(),
  images: z.array(image).max(1000).default([]),
  posts: z.array(z.object({
    title: z.string().trim().min(1).max(255),
    slug: z.string().max(255).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    excerpt: z.string().max(4000),
    content_html: z.string().max(500_000),
    featured_image: imageUrl.nullable(),
    category: term.nullable(),
    tags: z.array(term).max(100),
    published_at: z.iso.datetime().nullable(),
    source_status: z.enum(["publish", "draft", "pending", "future"]),
    comments_enabled: z.boolean()
  })).min(1).max(300)
});

async function ensureTerm(client: PoolClient, table: "categories" | "tags", value: z.infer<typeof term>) {
  const { rows } = await client.query<{ id: number }>(
    `INSERT INTO ${table} (name, slug) VALUES ($1, $2) ON CONFLICT (slug) DO NOTHING RETURNING id`,
    [value.name, value.slug]
  );
  if (rows[0]) return rows[0].id;
  const existing = await client.query<{ id: number }>(`SELECT id FROM ${table} WHERE slug = $1`, [value.slug]);
  return existing.rows[0]?.id;
}

export async function wordpressImportRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/admin/posts/wordpress-import", {
    preHandler: [authenticate, requireRole(["admin", "editor"])],
    bodyLimit: 8 * 1024 * 1024
  }, async (req, reply) => {
    const parsed = importRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid WordPress import data. Check the export and try again." });

    const authorId = Number(req.authUser?.sub);
    const imported: Array<{ slug: string; status: string }> = [];
    const skipped: string[] = [];
    const images = new Map<string, z.infer<typeof image>>();
    function addImage(value: string, alt = "", title = "") {
      if (!imageUrl.safeParse(value).success) return;
      const url = new URL(value);
      if (images.has(url.href)) return;
      images.set(url.href, {
        url: url.href,
        name: (title || url.pathname.split("/").at(-1) || "WordPress image").slice(0, 255),
        alt_text: alt.trim().slice(0, 255)
      });
    }
    for (const attachment of parsed.data.images) addImage(attachment.url, attachment.alt_text, attachment.name);
    let mediaAdded = 0;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(12381421)");
      const author = await client.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [authorId]);
      for (const post of parsed.data.posts) {
        const status = parsed.data.publish && post.source_status === "publish" ? "published" : "draft";
        const publishedAt = status === "published" ? post.published_at ?? new Date().toISOString() : null;
        const html = sanitizeBlogHtml(post.content_html);
        for (const element of DomUtils.getElementsByTagName("img", parseDocument(html).children)) {
          if (element.attribs.src) addImage(element.attribs.src, element.attribs.alt);
        }
        if (post.featured_image) addImage(post.featured_image);
        const postExcerpt = sanitizeHtml(post.excerpt, { allowedTags: [], allowedAttributes: {} }).trim().slice(0, 1000);
        const { rows } = await client.query<{ id: number }>(
          `INSERT INTO posts (title, slug, excerpt, content_html, featured_image, author_id, status,
            published_at, comments_enabled, meta_title, meta_description)
           VALUES ($1,$2,$3,$4,COALESCE($5,'/images/posts/featured-lg.jpg'),$6,$7,$8,$9,$1,$10)
           ON CONFLICT (slug) DO NOTHING RETURNING id`,
          [post.title, post.slug, postExcerpt, html, post.featured_image, authorId, status,
            publishedAt, post.comments_enabled, postExcerpt.slice(0, 500)]
        );
        const inserted = rows[0];
        if (!inserted) {
          skipped.push(post.slug);
          continue;
        }
        if (post.category) {
          const categoryId = await ensureTerm(client, "categories", post.category);
          if (categoryId) await client.query("UPDATE posts SET category_id = $1 WHERE id = $2", [categoryId, inserted.id]);
        }
        for (const tag of post.tags) {
          const tagId = await ensureTerm(client, "tags", tag);
          if (tagId) await client.query(
            "INSERT INTO post_tags (post_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [inserted.id, tagId]
          );
        }
        await client.query(
          `INSERT INTO post_revisions (post_id, author_id, author_name, title, excerpt, content_html)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [inserted.id, authorId, author.rows[0]?.name ?? "Admin", post.title, postExcerpt, html]
        );
        await client.query(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, ip_address)
           VALUES ($1, 'post.wordpress_import', 'post', $2, $3)`,
          [authorId, String(inserted.id), req.ip]
        );
        imported.push({ slug: post.slug, status });
      }
      if (images.size) {
        const insertedMedia = await client.query(
          `INSERT INTO media (name, type, folder, url, alt_text)
           SELECT image.name, 'image', 'WordPress', image.url, image.alt_text
           FROM jsonb_to_recordset($1::jsonb) AS image(name text, url text, alt_text text)
           WHERE NOT EXISTS (SELECT 1 FROM media WHERE media.url = image.url)`,
          [JSON.stringify([...images.values()])]
        );
        mediaAdded = insertedMedia.rowCount ?? 0;
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    if (imported.length) await refreshPublicContent();
    return reply.send({ imported, skipped, mediaAdded });
  });
}
