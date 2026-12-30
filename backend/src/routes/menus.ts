import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { cache } from "../cache/redis.js";
import { pool, query } from "../db/pool.js";
import { authenticate, requireRole } from "../plugins/auth.js";
import { safeSiteHref } from "../site-config.js";
import { invalidateNextCache } from "../utils/revalidate.js";

const VALID_LOCATIONS = ["", "header", "footer", "mobile"] as const;

function isSafeUrl(url: string): boolean {
  return url.trim() === "#" || Boolean(safeSiteHref(url));
}

async function getMenuItems(menuId: number, publicOnly: boolean) {
  const { rows } = await query<{ url: string; content_type: string; content_ref_id: number | null; resolved_url: string | null }>(
    `SELECT item.*, CASE item.content_type
       WHEN 'page' THEN CASE WHEN page.slug = 'home' THEN '/' ELSE '/' || page.slug END
       WHEN 'post' THEN '/blog/' || post.slug
       WHEN 'category' THEN '/category/' || category.slug
       WHEN 'tag' THEN '/tag/' || tag.slug
     END AS resolved_url
     FROM menu_items item
     LEFT JOIN pages page ON item.content_type = 'page' AND item.content_ref_id = page.id AND page.status = 'published'
     LEFT JOIN posts post ON item.content_type = 'post' AND item.content_ref_id = post.id AND post.status = 'published'
     LEFT JOIN categories category ON item.content_type = 'category' AND item.content_ref_id = category.id
     LEFT JOIN tags tag ON item.content_type = 'tag' AND item.content_ref_id = tag.id
     WHERE item.menu_id = $1 AND (NOT $2::boolean OR item.enabled)
     ORDER BY item.sort_order, item.id`,
    [menuId, publicOnly]
  );
  return rows.map(({ resolved_url, ...item }) => ({
    ...item,
    url: resolved_url ?? (publicOnly && item.content_type !== "custom" && item.content_ref_id ? "" : item.url)
  }));
}

function sanitizeCustomAttrs(attrs: Record<string, string>): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, val] of Object.entries(attrs)) {
    const k = key.trim().toLowerCase();
    if (/^(data|aria)-[a-z0-9-]+$/.test(k) && typeof val === "string") {
      clean[k] = val.slice(0, 200);
    }
  }
  return clean;
}

const MenuCreateSchema = z.strictObject({
  name: z.string().min(2).max(120),
  description: z.string().max(500).default(""),
  location: z.enum(VALID_LOCATIONS).default(""),
  status: z.enum(["active", "draft"]).default("active")
});

const MenuItemInputSchema = z.object({
  client_id: z.string().min(1).max(80),
  parent_client_id: z.string().max(80).nullable().default(null),
  sort_order: z.number().int().min(0).default(0),
  content_type: z.enum(["page", "post", "category", "tag", "custom"]).default("custom"),
  content_ref_id: z.number().int().positive().nullable().default(null),
  label: z.string().min(1).max(120),
  original_title: z.string().max(255).default(""),
  url: z.string().min(1).max(500).refine(isSafeUrl, "Invalid or unsafe URL"),
  title_attr: z.string().max(255).default(""),
  description: z.string().max(500).default(""),
  target: z.enum(["_self", "_blank"]).default("_self"),
  rel: z.string().max(120).default(""),
  external_indicator: z.boolean().default(false),
  css_class: z.string().max(255).default(""),
  icon: z.string().max(64).default(""),
  icon_position: z.enum(["left", "right"]).default("left"),
  show_dropdown_indicator: z.boolean().default(true),
  badge_text: z.string().max(40).default(""),
  badge_style: z.enum(["primary", "new", "popular", "featured"]).default("primary"),
  enabled: z.boolean().default(true),
  vis_desktop: z.boolean().default(true),
  vis_tablet: z.boolean().default(true),
  vis_mobile: z.boolean().default(true),
  custom_attrs: z.record(z.string(), z.string()).default({}),
  mega_menu: z.boolean().default(false),
  mega_columns: z.number().int().min(1).max(4).default(2)
});

const MenuSaveSchema = z.strictObject({
  name: z.string().min(2).max(120),
  description: z.string().max(500).default(""),
  location: z.enum(VALID_LOCATIONS).default(""),
  status: z.enum(["active", "draft"]).default("active"),
  items: z.array(MenuItemInputSchema).max(150)
});

const LocationsSchema = z.strictObject({
  header: z.number().int().positive().nullable().default(null),
  footer: z.number().int().positive().nullable().default(null),
  mobile: z.number().int().positive().nullable().default(null)
});

export async function menusRoutes(app: FastifyInstance): Promise<void> {
  // Public: get active menus for frontend locations
  app.get("/api/menus/locations", async (_req, reply) => {
    const version = await cache.getVersion();
    const cacheKey = `cf:v${version}:menus:locations`;
    const cached = await cache.get<Record<string, unknown>>(cacheKey);
    if (cached) {
      reply.header("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
      return reply.send(cached);
    }

    const menusRes = await query<{ id: number; name: string; location: string }>(
      "SELECT id, name, location FROM menus WHERE status = 'active' AND location <> ''"
    );
    const result: Record<string, { id: number; name: string; items: unknown[] } | null> = {
      header: null,
      footer: null,
      mobile: null
    };

    for (const m of menusRes.rows) {
      result[m.location] = { id: m.id, name: m.name, items: await getMenuItems(m.id, true) };
    }

    const payload = { locations: result };
    await cache.set(cacheKey, payload, 180);
    reply.header("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
    return reply.send(payload);
  });

  // Admin: list all menus + item counts
  app.get("/api/admin/menus", { preHandler: [authenticate] }, async (_req, reply) => {
    const res = await query(
      `SELECT m.*, COUNT(mi.id)::int AS item_count
       FROM menus m
       LEFT JOIN menu_items mi ON mi.menu_id = m.id
       GROUP BY m.id
       ORDER BY m.id ASC`
    );
    return reply.send({ items: res.rows });
  });

  // Admin: create menu
  app.post(
    "/api/admin/menus",
    { preHandler: [authenticate, requireRole(["admin", "editor"])] },
    async (req, reply) => {
      const parsed = MenuCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid menu input", details: parsed.error.flatten() });
      }
      const d = parsed.data;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const dup = await client.query("SELECT id FROM menus WHERE LOWER(name) = LOWER($1)", [d.name.trim()]);
        if ((dup.rowCount ?? 0) > 0) {
          await client.query("ROLLBACK");
          return reply.code(409).send({ error: "A menu with this name already exists." });
        }
        if (d.location && d.status === "active") {
          await client.query("UPDATE menus SET location = '' WHERE location = $1", [d.location]);
        }
        const inserted = await client.query(
          `INSERT INTO menus (name, description, location, status) VALUES ($1, $2, $3, $4) RETURNING *`,
          [d.name.trim(), d.description.trim(), d.location, d.status]
        );
        await client.query(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, ip_address)
           VALUES ($1, 'menu.create', 'menu', $2, $3)`,
          [Number(req.authUser?.sub ?? 1), String(inserted.rows[0].id), req.ip]
        );
        await client.query("COMMIT");
        await cache.bumpVersion();
        await invalidateNextCache({ scope: "global" });
        return reply.code(201).send({ menu: inserted.rows[0] });
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  );

  // Admin: update location assignments
  app.put(
    "/api/admin/menus/locations",
    { preHandler: [authenticate, requireRole(["admin", "editor"])] },
    async (req, reply) => {
      const parsed = LocationsSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid location assignment" });
      const d = parsed.data;

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("UPDATE menus SET location = '' WHERE location IN ('header', 'footer', 'mobile')");
        for (const loc of ["header", "footer", "mobile"] as const) {
          const menuId = d[loc];
          if (menuId) {
            await client.query("UPDATE menus SET location = $1, status = 'active', updated_at = NOW() WHERE id = $2", [
              loc,
              menuId
            ]);
          }
        }
        await client.query("COMMIT");
        await cache.bumpVersion();
        await invalidateNextCache({ scope: "global" });
        return reply.send({ ok: true });
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  );

  // Admin: get single menu + items + available content sources
  app.get("/api/admin/menus/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const menuId = Number(id);
    const menuRes = await query("SELECT * FROM menus WHERE id = $1 LIMIT 1", [menuId]);
    if (!menuRes.rows[0]) return reply.code(404).send({ error: "Menu not found" });

    const [items, pagesRes, postsRes, catsRes, tagsRes] = await Promise.all([
      getMenuItems(menuId, false),
      query("SELECT id, title, slug FROM pages WHERE status = 'published' ORDER BY id ASC"),
      query("SELECT id, title, slug FROM posts WHERE status = 'published' ORDER BY published_at DESC NULLS LAST"),
      query("SELECT id, name, slug FROM categories ORDER BY name ASC"),
      query("SELECT id, name, slug FROM tags ORDER BY name ASC")
    ]);

    return reply.send({
      menu: menuRes.rows[0],
      items,
      sources: {
        pages: pagesRes.rows,
        posts: postsRes.rows,
        categories: catsRes.rows,
        tags: tagsRes.rows
      }
    });
  });

  // Admin: save full menu + items hierarchy in transaction
  app.put(
    "/api/admin/menus/:id",
    { preHandler: [authenticate, requireRole(["admin", "editor"])] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const menuId = Number(id);
      const parsed = MenuSaveSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid menu configuration", details: parsed.error.flatten() });
      }
      const d = parsed.data;

      // Prevent circular parent references
      const parentMap = new Map<string, string | null>(d.items.map((it) => [it.client_id, it.parent_client_id]));
      for (const it of d.items) {
        let cur: string | null = it.parent_client_id;
        let depth = 0;
        const visited = new Set<string>([it.client_id]);
        while (cur) {
          if (visited.has(cur)) {
            return reply.code(400).send({ error: "Circular menu hierarchy detected." });
          }
          visited.add(cur);
          cur = parentMap.get(cur) ?? null;
          depth += 1;
          if (depth > 3) {
            return reply.code(400).send({ error: "Maximum menu nesting depth (3 levels) exceeded." });
          }
        }
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const exists = await client.query("SELECT id FROM menus WHERE id = $1", [menuId]);
        if ((exists.rowCount ?? 0) === 0) {
          await client.query("ROLLBACK");
          return reply.code(404).send({ error: "Menu not found" });
        }

        if (d.location && d.status === "active") {
          await client.query("UPDATE menus SET location = '' WHERE location = $1 AND id <> $2", [d.location, menuId]);
        }

        await client.query(
          `UPDATE menus SET name = $1, description = $2, location = $3, status = $4, updated_at = NOW() WHERE id = $5`,
          [d.name.trim(), d.description.trim(), d.location, d.status, menuId]
        );

        await client.query("DELETE FROM menu_items WHERE menu_id = $1", [menuId]);

        const idMapping = new Map<string, number>();
        for (let idx = 0; idx < d.items.length; idx++) {
          const it = d.items[idx]!;
          const ins = await client.query<{ id: number }>(
            `INSERT INTO menu_items (
               menu_id, parent_id, sort_order, content_type, content_ref_id,
               label, original_title, url, title_attr, description, target, rel,
               external_indicator, css_class, icon, icon_position, show_dropdown_indicator,
               badge_text, badge_style, enabled, vis_desktop, vis_tablet, vis_mobile,
               custom_attrs, mega_menu, mega_columns
             ) VALUES (
               $1, NULL, $2, $3, $4,
               $5, $6, $7, $8, $9, $10, $11,
               $12, $13, $14, $15, $16,
               $17, $18, $19, $20, $21, $22,
               $23::jsonb, $24, $25
             ) RETURNING id`,
            [
              menuId,
              idx,
              it.content_type,
              it.content_ref_id,
              it.label.trim(),
              it.original_title,
              it.url.trim(),
              it.title_attr,
              it.description,
              it.target,
              it.rel,
              it.external_indicator,
              it.css_class,
              it.icon,
              it.icon_position,
              it.show_dropdown_indicator,
              it.badge_text,
              it.badge_style,
              it.enabled,
              it.vis_desktop,
              it.vis_tablet,
              it.vis_mobile,
              JSON.stringify(sanitizeCustomAttrs(it.custom_attrs)),
              it.mega_menu,
              it.mega_columns
            ]
          );
          idMapping.set(it.client_id, ins.rows[0]!.id);
        }

        for (const it of d.items) {
          if (it.parent_client_id && idMapping.has(it.parent_client_id)) {
            const dbId = idMapping.get(it.client_id)!;
            const parentDbId = idMapping.get(it.parent_client_id)!;
            await client.query("UPDATE menu_items SET parent_id = $1 WHERE id = $2", [parentDbId, dbId]);
          }
        }

        await client.query(
          `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address)
           VALUES ($1, 'menu.update', 'menu', $2, $3::jsonb, $4)`,
          [Number(req.authUser?.sub ?? 1), String(menuId), JSON.stringify({ itemCount: d.items.length }), req.ip]
        );

        await client.query("COMMIT");
        await cache.bumpVersion();
        await invalidateNextCache({ scope: "global" });
        return reply.send({ ok: true });
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  );

  // Admin: duplicate menu
  app.post(
    "/api/admin/menus/:id/duplicate",
    { preHandler: [authenticate, requireRole(["admin", "editor"])] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const sourceId = Number(id);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const src = await client.query<{ name: string; description: string }>(
          "SELECT name, description FROM menus WHERE id = $1 LIMIT 1",
          [sourceId]
        );
        if (!src.rows[0]) {
          await client.query("ROLLBACK");
          return reply.code(404).send({ error: "Menu not found" });
        }
        const copyName = `${src.rows[0].name} (Copy ${Date.now().toString().slice(-4)})`;
        const newMenu = await client.query<{ id: number }>(
          `INSERT INTO menus (name, description, location, status) VALUES ($1, $2, '', 'draft') RETURNING id`,
          [copyName, src.rows[0].description]
        );
        const newMenuId = newMenu.rows[0]!.id;

        const oldItems = await client.query("SELECT * FROM menu_items WHERE menu_id = $1 ORDER BY sort_order ASC, id ASC", [sourceId]);
        const oldToNew = new Map<number, number>();
        for (const row of oldItems.rows) {
          const ins = await client.query<{ id: number }>(
            `INSERT INTO menu_items (
               menu_id, parent_id, sort_order, content_type, content_ref_id,
               label, original_title, url, title_attr, description, target, rel,
               external_indicator, css_class, icon, icon_position, show_dropdown_indicator,
               badge_text, badge_style, enabled, vis_desktop, vis_tablet, vis_mobile,
               custom_attrs, mega_menu, mega_columns
             ) VALUES (
               $1, NULL, $2, $3, $4,
               $5, $6, $7, $8, $9, $10, $11,
               $12, $13, $14, $15, $16,
               $17, $18, $19, $20, $21, $22,
               $23::jsonb, $24, $25
             ) RETURNING id`,
            [
              newMenuId, row.sort_order, row.content_type, row.content_ref_id,
              row.label, row.original_title, row.url, row.title_attr, row.description, row.target, row.rel,
              row.external_indicator, row.css_class, row.icon, row.icon_position, row.show_dropdown_indicator,
              row.badge_text, row.badge_style, row.enabled, row.vis_desktop, row.vis_tablet, row.vis_mobile,
              JSON.stringify(row.custom_attrs || {}), row.mega_menu, row.mega_columns
            ]
          );
          oldToNew.set(row.id, ins.rows[0]!.id);
        }

        for (const row of oldItems.rows) {
          if (row.parent_id && oldToNew.has(row.parent_id)) {
            await client.query("UPDATE menu_items SET parent_id = $1 WHERE id = $2", [
              oldToNew.get(row.parent_id)!,
              oldToNew.get(row.id)!
            ]);
          }
        }

        await client.query("COMMIT");
        return reply.code(201).send({ menu: { id: newMenuId, name: copyName } });
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  );

  // Admin: delete menu
  app.delete(
    "/api/admin/menus/:id",
    { preHandler: [authenticate, requireRole(["admin", "editor"])] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      await query("DELETE FROM menus WHERE id = $1", [Number(id)]);
      await cache.bumpVersion();
      await invalidateNextCache({ scope: "global" });
      return reply.send({ ok: true });
    }
  );
}
