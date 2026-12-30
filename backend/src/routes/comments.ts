import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { refreshPublicContent } from "../utils/revalidate.js";
import { query } from "../db/pool.js";
import { recaptchaTokenInput, type Recaptcha } from "../google/recaptcha.js";
import { authenticate } from "../plugins/auth.js";

const CommentCreateSchema = z.strictObject({
  post_id: z.number().int().positive(),
  author_name: z.string().min(2).max(120),
  author_email: z.string().email(),
  content: z.string().min(2).max(3000),
  parent_id: z.number().int().positive().nullable().optional(),
  captchaToken: recaptchaTokenInput
});

const CommentStatusSchema = z.strictObject({
  status: z.enum(["approved", "pending", "spam"])
});

const BulkCommentSchema = z.strictObject({
  ids: z.array(z.number().int().positive().max(2147483647)).min(1).max(100),
  action: z.enum(["approved", "pending", "spam", "trash", "restore"])
});
type CommentAction = z.infer<typeof BulkCommentSchema>["action"];

async function moderateComments(ids: number[], action: CommentAction) {
  const res = action === "trash"
    ? await query("UPDATE comments SET previous_status = status, status = 'trash' WHERE id = ANY($1::integer[]) AND status <> 'trash' RETURNING *", [ids])
    : action === "restore"
      ? await query("UPDATE comments SET status = COALESCE(previous_status, 'pending'), previous_status = NULL WHERE id = ANY($1::integer[]) AND status = 'trash' RETURNING *", [ids])
      : await query("UPDATE comments SET status = $2 WHERE id = ANY($1::integer[]) AND status <> 'trash' RETURNING *", [ids, action]);
  if (res.rowCount) await refreshPublicContent();
  return res.rows;
}

export async function commentsRoutes(app: FastifyInstance, { recaptcha }: { recaptcha: Recaptcha }): Promise<void> {
  app.post(
    "/api/comments",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const parsed = CommentCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid comment input", details: parsed.error.flatten() });
      }
      const d = parsed.data;
      if (!await recaptcha.allow(reply, "comment", d.captchaToken)) return;

      const [settingRes, postRes] = await Promise.all([
        query(`SELECT value FROM settings WHERE key = 'comments_global_enabled' LIMIT 1`),
        query<{ comments_enabled: boolean }>(`SELECT comments_enabled FROM posts WHERE id = $1 AND status = 'published' LIMIT 1`, [d.post_id])
      ]);
      if (!postRes.rowCount) return reply.code(404).send({ error: "Article not found." });
      if (d.parent_id != null) {
        const parent = await query("SELECT 1 FROM comments WHERE id = $1 AND post_id = $2 AND status = 'approved'", [d.parent_id, d.post_id]);
        if (!parent.rowCount) return reply.code(400).send({ error: "Reply target is not available." });
      }
      if (settingRes.rows[0]?.value === false || postRes.rows[0]?.comments_enabled === false) {
        return reply.code(403).send({ error: "Comments are disabled for this article." });
      }

      const urlCount = (d.content.match(/https?:\/\//gi) || []).length;
      const spamKeywords = /\b(viagra|casino|crypto giveaway|buy followers|loan approval|porn|xxx)\b/i;
      const initialStatus = urlCount >= 3 || spamKeywords.test(d.content) ? "spam" : "pending";

      const res = await query(
        `INSERT INTO comments (post_id, author_name, author_email, content, status, parent_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, author_name, content, status, created_at`,
        [d.post_id, d.author_name, d.author_email, d.content, initialStatus, d.parent_id ?? null]
      );
      return reply.code(201).send({ comment: res.rows[0] });
    }
  );

  app.get("/api/admin/comments", { preHandler: [authenticate] }, async (req, reply) => {
    const { status } = req.query as { status?: string };
    const where = status && status !== "all" ? "WHERE c.status = $1" : "WHERE c.status <> 'trash'";
    const params = status && status !== "all" ? [status] : [];
    const res = await query(
      `SELECT c.*, p.title AS post_title, p.slug AS post_slug
       FROM comments c
       LEFT JOIN posts p ON p.id = c.post_id
       ${where}
       ORDER BY c.created_at DESC`,
      params
    );
    return reply.send({ items: res.rows });
  });

  app.patch("/api/admin/comments/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = CommentStatusSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid status" });

    const rows = await moderateComments([Number(id)], parsed.data.status);
    if (!rows.length) return reply.code(404).send({ error: "Active comment not found" });
    return reply.send({ comment: rows[0] });
  });

  app.post("/api/admin/comments/bulk", { preHandler: [authenticate] }, async (req, reply) => {
    const parsed = BulkCommentSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid moderation selection." });
    const rows = await moderateComments(parsed.data.ids, parsed.data.action);
    return reply.send({ changed: rows.length });
  });

  app.post("/api/admin/comments/:id/restore", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const rows = await moderateComments([Number(id)], "restore");
    if (!rows.length) return reply.code(404).send({ error: "Trashed comment not found" });
    return reply.send({ comment: rows[0] });
  });

  app.get("/api/admin/comments/settings", { preHandler: [authenticate] }, async (_req, reply) => {
    const res = await query(`SELECT value FROM settings WHERE key = 'comments_global_enabled' LIMIT 1`);
    return reply.send({ enabled: res.rows[0]?.value !== false });
  });

  app.put("/api/admin/comments/settings", { preHandler: [authenticate] }, async (req, reply) => {
    const parsed = z.strictObject({ enabled: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid comment settings." });
    const { enabled } = parsed.data;
    await query(
      `INSERT INTO settings (key, value) VALUES ('comments_global_enabled', $1::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [JSON.stringify(enabled)]
    );
    await refreshPublicContent();
    return reply.send({ enabled });
  });

  app.post("/api/admin/comments/:id/reply", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const content = String((req.body as { content?: string })?.content || "").trim();
    if (content.length < 2 || content.length > 3000) return reply.code(400).send({ error: "Reply must contain 2 to 3000 characters." });

    const parentRes = await query<{ post_id: number }>(`SELECT post_id FROM comments WHERE id = $1 AND status <> 'trash' LIMIT 1`, [Number(id)]);
    const parent = parentRes.rows[0];
    if (!parent) return reply.code(404).send({ error: "Parent comment not found" });

    const userRes = await query<{ name: string; email: string }>(`SELECT name, email FROM users WHERE id = $1 LIMIT 1`, [
      Number(req.authUser?.sub ?? 1)
    ]);
    const adminUser = userRes.rows[0] ?? { name: "Admin", email: "admin@contentflow.io" };

    const res = await query(
      `INSERT INTO comments (post_id, author_name, author_email, content, status, parent_id)
       VALUES ($1, $2, $3, $4, 'approved', $5)
       RETURNING *`,
      [parent.post_id, adminUser.name, adminUser.email, content, Number(id)]
    );
    await refreshPublicContent();
    return reply.code(201).send({ reply: res.rows[0] });
  });

  app.delete("/api/admin/comments/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const rows = await moderateComments([Number(id)], "trash");
    if (!rows.length) return reply.code(404).send({ error: "Active comment not found" });
    return reply.send({ ok: true });
  });
}
