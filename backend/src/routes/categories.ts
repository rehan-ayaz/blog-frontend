import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { publicContentCacheVersion } from "../cache/public-content-version.js";
import { cache } from "../cache/redis.js";
import { query } from "../db/pool.js";
import { authenticate } from "../plugins/auth.js";
import { refreshPublicContent } from "../utils/revalidate.js";

const CategorySchema = z.strictObject({
  name: z.string().min(2).max(100),
  slug: z.string().min(2).max(120).regex(/^[a-z0-9-]+$/).optional(),
  description: z.string().max(500).default(""),
  parent_id: z.number().int().positive().max(2147483647).nullable().optional(),
  image_url: z.string().max(500).default(""),
  meta_title: z.string().max(255).default(""),
  meta_description: z.string().max(500).default("")
});

const TagSchema = z.strictObject({
  name: z.string().min(2).max(100),
  slug: z.string().min(2).max(120).regex(/^[a-z0-9-]+$/).optional(),
  description: z.string().max(500).default(""),
  meta_title: z.string().max(255).default(""),
  meta_description: z.string().max(500).default("")
});

function toSlug(v: string): string {
  return v.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function categoryParentError(error: unknown): string | undefined {
  if (!error || typeof error !== "object" || !("constraint" in error)) return;
  if (error.constraint === "categories_parent_id_fkey") return "The selected parent category no longer exists.";
  if (error.constraint === "categories_parent_cycle") return "A category cannot be its own parent or belong to one of its descendants.";
}

export async function categoriesRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/categories", async (_req, reply) => {
    const version = await publicContentCacheVersion(await cache.getVersion(), query<{ revision: string }>);
    const key = `cf:v${version}:categories`;
    const cached = await cache.get<unknown[]>(key);
    if (cached) return reply.send({ items: cached });

    // Collapse concurrent misses for this content version and only join published posts.
    // Filtering in the LEFT JOIN preserves categories with zero published posts.
    const items = await cache.load(key, async () => {
      const res = await query(
        `SELECT c.id, c.name, c.slug, c.description, c.parent_id, c.image_url, c.meta_title, c.meta_description,
                p2.name AS parent_name,
                (SELECT value FROM settings WHERE key='listing_seo:category:'||c.id) AS seo_controls,
                COUNT(p.id)::int AS post_count
         FROM categories c
         LEFT JOIN categories p2 ON c.parent_id = p2.id
         LEFT JOIN posts p ON p.category_id = c.id AND p.status = 'published'
         GROUP BY c.id, p2.name
         ORDER BY c.name ASC`
      );
      await cache.set(key, res.rows, 300);
      return res.rows;
    });
    return reply.send({ items });
  });

  app.post("/api/admin/categories", { preHandler: [authenticate] }, async (req, reply) => {
    const parsed = CategorySchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid category", details: parsed.error.flatten() });
    const d = parsed.data;
    const slug = d.slug || toSlug(d.name);
    const res = await query(
      `INSERT INTO categories (name, slug, description, parent_id, image_url, meta_title, meta_description)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [d.name, slug, d.description, d.parent_id ?? null, d.image_url, d.meta_title, d.meta_description]
    ).catch((error: unknown) => {
      const reason = categoryParentError(error);
      if (reason) return { error: reason } as const;
      throw error;
    });
    if ("error" in res) return reply.code(400).send({ error: res.error });
    await refreshPublicContent();
    return reply.code(201).send({ category: res.rows[0] });
  });

  app.put("/api/admin/categories/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const catId = Number(id);
    const parsed = CategorySchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid category", details: parsed.error.flatten() });
    const d = parsed.data;
    const slug = d.slug || toSlug(d.name);
    const parentId = d.parent_id ?? null;
    const res = await query(
      `UPDATE categories
       SET name = $1, slug = $2, description = $3, parent_id = $4, image_url = $5, meta_title = $6, meta_description = $7
       WHERE id = $8 RETURNING *`,
      [d.name, slug, d.description, parentId, d.image_url, d.meta_title, d.meta_description, catId]
    ).catch((error: unknown) => {
      const reason = categoryParentError(error);
      if (reason) return { error: reason } as const;
      throw error;
    });
    if ("error" in res) return reply.code(400).send({ error: res.error });
    if (!res.rows[0]) return reply.code(404).send({ error: "Category not found" });
    await refreshPublicContent();
    return reply.send({ category: res.rows[0] });
  });

  app.delete("/api/admin/categories/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    await query("DELETE FROM categories WHERE id = $1", [Number(id)]);
    await refreshPublicContent();
    return reply.send({ ok: true });
  });

  app.get("/api/tags", async (_req, reply) => {
    const res = await query(
      `SELECT t.*, (SELECT value FROM settings WHERE key='listing_seo:tag:'||t.id) AS seo_controls, COUNT(pt.post_id)::int AS post_count, COUNT(p.id) FILTER (WHERE p.status = 'published')::int AS published_post_count
       FROM tags t
       LEFT JOIN post_tags pt ON pt.tag_id = t.id
       LEFT JOIN posts p ON p.id = pt.post_id
       GROUP BY t.id
       ORDER BY t.name ASC`
    );
    return reply.send({ items: res.rows });
  });

  app.post("/api/admin/tags", { preHandler: [authenticate] }, async (req, reply) => {
    const parsed = TagSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid tag" });
    const d = parsed.data;
    const slug = d.slug || toSlug(d.name);
    const res = await query(
      "INSERT INTO tags (name, slug, description, meta_title, meta_description) VALUES ($1, $2, $3, $4, $5) RETURNING *",
      [d.name, slug, d.description, d.meta_title, d.meta_description]
    );
    await refreshPublicContent();
    return reply.code(201).send({ tag: res.rows[0] });
  });

  app.put("/api/admin/tags/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = TagSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid tag" });
    const d = parsed.data;
    const slug = d.slug || toSlug(d.name);
    const res = await query(
      `UPDATE tags SET name = $1, slug = $2, description = $3, meta_title = $4, meta_description = $5
       WHERE id = $6 RETURNING *`,
      [d.name, slug, d.description, d.meta_title, d.meta_description, Number(id)]
    );
    if (!res.rows[0]) return reply.code(404).send({ error: "Tag not found" });
    await refreshPublicContent();
    return reply.send({ tag: res.rows[0] });
  });

  app.delete("/api/admin/tags/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    await query("DELETE FROM tags WHERE id = $1", [Number(id)]);
    await refreshPublicContent();
    return reply.send({ ok: true });
  });
}
