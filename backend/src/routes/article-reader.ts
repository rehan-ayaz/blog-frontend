import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { readReaderSettings, readerSettingsSchema } from "../article-reader.js";
import { pool, query } from "../db/pool.js";
import { authenticate, requireRole } from "../plugins/auth.js";
import { invalidateNextCache } from "../utils/revalidate.js";

const endpoint = "/api/admin/article-reader";
const access = { preHandler: [authenticate, requireRole(["admin"])] };
const updateSchema = z.strictObject({
  settings: readerSettingsSchema,
  revision: z.string().min(1).max(80).nullable()
});

type ReaderRow = { value: unknown; updated_at: Date; revision: string };

export async function articleReaderRoutes(app: FastifyInstance) {
  app.get(endpoint, access, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    try {
      const { rows } = await query<ReaderRow>(
        "SELECT value, updated_at, updated_at::text AS revision FROM settings WHERE key = 'article_reader'"
      );
      const row = rows[0];
      return reply.send({ settings: readReaderSettings(row?.value), updatedAt: row?.updated_at ?? null, revision: row?.revision ?? null });
    } catch {
      req.log.error("Could not load Article Reader settings");
      return reply.code(500).send({ error: "Could not load Article Reader settings." });
    }
  });

  app.put(endpoint, access, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Choose valid Article Reader settings." });
    const { settings, revision } = parsed.data;

    // Record the change in one statement. A stale editor cannot overwrite another admin's save.
    const result = await pool.query<ReaderRow>(
      `WITH changed AS (
         INSERT INTO settings (key, value, is_encrypted, updated_at)
         SELECT 'article_reader', $1::jsonb, FALSE, clock_timestamp()
         WHERE $2::text IS NULL OR EXISTS (SELECT 1 FROM settings WHERE key = 'article_reader')
         ON CONFLICT (key) DO UPDATE
           SET value = EXCLUDED.value, is_encrypted = FALSE, updated_at = clock_timestamp()
         WHERE settings.updated_at::text = $2
         RETURNING value, updated_at, updated_at::text AS revision
       ), event AS (
         INSERT INTO audit_logs (user_id, action, entity_type, entity_id)
         SELECT $3, 'settings.article_reader', 'setting', 'article_reader' FROM changed
       )
       SELECT value, updated_at, revision FROM changed`,
      [JSON.stringify(settings), revision, Number(req.authUser!.sub)]
    ).catch(() => {
      req.log.error("Could not save Article Reader settings");
      return null;
    });

    if (!result) return reply.code(500).send({ error: "Could not save Article Reader settings." });
    const row = result.rows[0];
    if (!row) return reply.code(409).send({ error: "Another admin updated the settings. Reload before saving again." });
    await invalidateNextCache({ scope: "settings" });
    return reply.send({ settings, updatedAt: row.updated_at, revision: row.revision });
  });
}
