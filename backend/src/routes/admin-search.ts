import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { query } from "../db/pool.js";
import { authenticate } from "../plugins/auth.js";

const SearchQuery = z.object({ q: z.string().trim().min(2).max(120) });
type Result = { id: number; label: string; kind: "post" | "page" | "form" | "media" };
const posts = "SELECT id, title AS label, slug AS alias, 'post' AS kind FROM posts WHERE status <> 'trash'";

export async function adminSearchRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/admin/search", { preHandler: [authenticate] }, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const parsed = SearchQuery.safeParse(req.query);
    if (!parsed.success) return reply.code(400).send({ error: "Search must be 2-120 characters." });

    const role = req.authUser?.role;
    const writer = role === "author" || role === "contributor";
    const editorial = role === "admin" || role === "editor";
    if (!writer && !editorial) return reply.code(403).send({ error: "Insufficient permissions" });

    // Fixed SQL fragments only. Input is bound and matched literally, not as a wildcard.
    const source = writer ? posts + " AND author_id = $2" : posts +
      " UNION ALL SELECT id, title, slug, 'page' FROM pages" +
      " UNION ALL SELECT id, name, slug, 'form' FROM forms" +
      " UNION ALL SELECT id, name, title, 'media' FROM media";
    const q = parsed.data.q.toLowerCase();
    const { rows } = await query<Result>(
      "WITH candidates AS (" + source + "), ranked AS (" +
      " SELECT id, label, kind, row_number() OVER (PARTITION BY kind ORDER BY" +
      " CASE WHEN lower(label) = $1 THEN 0 WHEN strpos(lower(label), $1) = 1 THEN 1 ELSE 2 END," +
      " lower(label), id) AS rank FROM candidates" +
      " WHERE strpos(lower(label), $1) > 0 OR strpos(lower(alias), $1) > 0)" +
      " SELECT id, label, kind FROM ranked WHERE rank <= 5 ORDER BY kind, rank",
      writer ? [q, Number(req.authUser?.sub)] : [q]
    );
    return reply.send({ items: rows });
  });
}
