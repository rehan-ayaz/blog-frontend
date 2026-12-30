import type { FastifyInstance, FastifyReply } from "fastify";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { pool, query } from "../db/pool.js";
import { authenticate, requireRole } from "../plugins/auth.js";
import { createBackup, importBackup, restoreBackup } from "../backup-service.js";
import { BackupError, CHUNK_BYTES, EXPORT_CHUNK_BYTES, MAX_ARCHIVE_BYTES, passphraseSchema } from "../backup-format.js";
import { refreshPublicContent } from "../utils/revalidate.js";

const endpoint = "/api/admin/backup";
const access = { preHandler: [authenticate, requireRole(["admin"])] };
const writeAccess = { ...access, config: { rateLimit: { max: 8, timeWindow: "1 minute" } } };
const pass = z.strictObject({ passphrase: passphraseSchema });
const confirmation = pass.extend({ confirmed: z.literal(true) });
const idSchema = z.uuid();
const start = z.strictObject({ size: z.number().int().min(1).max(MAX_ARCHIVE_BYTES) });
const chunk = z.strictObject({ offset: z.number().int().nonnegative().max(MAX_ARCHIVE_BYTES), data: z.string().min(4).max(Math.ceil(CHUNK_BYTES / 3) * 4) });

function failure(reply: FastifyReply, error: unknown) {
  if (error instanceof BackupError) return reply.code(error.status).send({ error: error.message });
  // Database, constraint or provider errors may contain private row values.
  return reply.code(503).send({ error: "Backup operation could not complete. Existing database records were not changed by a failed restore." });
}

export async function backupRoutes(app: FastifyInstance) {
  app.get(endpoint, access, async (_req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    try {
      const rows = (await query(`SELECT id,kind,created_at AS "createdAt",size_bytes::float8 AS "sizeBytes",manifest
        FROM cf_backup_history ORDER BY created_at DESC`)).rows;
      return reply.send({ history: rows, maxBytes: MAX_ARCHIVE_BYTES, chunkBytes: CHUNK_BYTES, exportChunkBytes: EXPORT_CHUNK_BYTES });
    } catch (error) { return failure(reply,error); }
  });
  app.post(endpoint + "/create", writeAccess, async (req, reply) => {
    const parsed = pass.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Use a passphrase of at least 12 characters." });
    try { return reply.code(201).send(await createBackup(parsed.data.passphrase, req.authUser!.sub)); }
    catch (error) { return failure(reply,error); }
  });
  app.get(endpoint + "/:id/export", access, async (req, reply) => {
    const id = idSchema.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: "Invalid backup ID." });
    try {
      const record = (await query<{ archive: Buffer }>("SELECT archive FROM cf_backup_history WHERE id=$1", [id.data])).rows[0];
      if (!record) return reply.code(404).send({ error: "Backup not found." });
      return reply.header("Cache-Control", "private, no-store").header("X-Content-Type-Options", "nosniff")
        .header("Content-Disposition", 'attachment; filename="contentflow-' + id.data + '.cfbackup"')
        .type("application/octet-stream").send(record.archive);
    } catch (error) { return failure(reply,error); }
  });
  // Serverless responses are capped. Deliver the encrypted archive in bounded
  // pieces so a complete backup larger than a single response remains exportable.
  app.get(endpoint + "/:id/export-chunk", access, async (req, reply) => {
    const id = idSchema.safeParse((req.params as { id: string }).id);
    const parsed = z.strictObject({ offset: z.string().regex(/^\d{1,9}$/).transform(Number).refine(n => n >= 0 && n < MAX_ARCHIVE_BYTES) }).safeParse(req.query);
    if (!id.success || !parsed.success) return reply.code(400).send({ error: "Invalid backup export offset." });
    try {
      const row = (await query<{ archive: Buffer; size: number }>("SELECT substring(archive FROM $2::int + 1 FOR $3::int) AS archive,size_bytes::int AS size FROM cf_backup_history WHERE id=$1",[id.data,parsed.data.offset,EXPORT_CHUNK_BYTES])).rows[0];
      if (!row) return reply.code(404).send({ error: "Backup not found." });
      if (parsed.data.offset >= row.size || !row.archive.length) return reply.code(416).send({ error: "Backup export offset is outside the file." });
      return reply.header("Cache-Control","private, no-store").header("X-Content-Type-Options","nosniff").type("application/octet-stream").send(row.archive);
    } catch (error) { return failure(reply,error); }
  });
  app.delete(endpoint + "/:id", writeAccess, async (req, reply) => {
    const id = idSchema.safeParse((req.params as { id: string }).id);
    if (!id.success || !z.strictObject({ confirmed: z.literal(true) }).safeParse(req.body).success) return reply.code(400).send({ error: "Confirm the backup deletion." });
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const result = await db.query("DELETE FROM cf_backup_history WHERE id=$1", [id.data]);
      if (!result.rowCount) { await db.query("ROLLBACK"); return reply.code(404).send({ error: "Backup not found." }); }
      await db.query("INSERT INTO audit_logs(user_id,action,entity_type,entity_id) VALUES ($1,'backup.delete','backup',$2)", [req.authUser!.sub,id.data]);
      await db.query("COMMIT");
      return reply.send({ deleted: true });
    } catch (error) { await db.query("ROLLBACK").catch(() => {}); return failure(reply,error); }
    finally { db.release(); }
  });
  app.post(endpoint + "/:id/restore", writeAccess, async (req, reply) => {
    const id = idSchema.safeParse((req.params as { id: string }).id);
    const parsed = confirmation.safeParse(req.body);
    if (!id.success || !parsed.success) return reply.code(400).send({ error: "Confirm restore and enter the backup passphrase." });
    try {
      const result = await restoreBackup(id.data, parsed.data.passphrase, req.authUser!.sub);
      // The restore is committed. Cache invalidation failure cannot turn it into a failed restore.
      await refreshPublicContent().catch(() => {});
      reply.clearCookie("cf_access_token", { path: "/" });
      reply.clearCookie("cf_refresh_token", { path: "/api/auth" });
      reply.clearCookie("cf_admin_session", { path: "/admin" });
      return reply.send(result);
    } catch (error) { return failure(reply,error); }
  });

  // Upload an encrypted file in bounded chunks. No application data is changed
  // until import validation succeeds and the user separately confirms restore.
  app.post(endpoint + "/import/start", writeAccess, async (req, reply) => {
    const parsed = start.safeParse(req.body);
    if (!parsed.success) return reply.code(413).send({ error: "Invalid or oversized backup file." });
    const actor = req.authUser!.sub;
    const id = randomUUID();
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", ["backup-import:" + actor]);
      await db.query("DELETE FROM cf_backup_imports WHERE expires_at<now() AND actor_id=$1", [actor]);
      const count = (await db.query<{ count: string }>("SELECT count(*)::text AS count FROM cf_backup_imports WHERE actor_id=$1",[actor])).rows[0];
      if (Number(count?.count ?? 0) >= 2) { await db.query("ROLLBACK"); return reply.code(409).send({ error: "Too many pending backup imports. Cancel an upload or wait for it to expire." }); }
      await db.query("INSERT INTO cf_backup_imports(id,actor_id,expected_size) VALUES ($1,$2,$3)", [id,actor,parsed.data.size]);
      await db.query("COMMIT");
      return reply.code(201).send({ id });
    } catch (error) { await db.query("ROLLBACK").catch(() => {}); return failure(reply,error); }
    finally { db.release(); }
  });
  app.patch(endpoint + "/import/:id", { ...access, bodyLimit: 750_000, config: { rateLimit: { max: 300, timeWindow: "1 minute" } } }, async (req, reply) => {
    const id = idSchema.safeParse((req.params as { id: string }).id);
    const parsed = chunk.safeParse(req.body);
    if (!id.success || !parsed.success) return reply.code(400).send({ error: "Invalid import chunk." });
    const bytes = Buffer.from(parsed.data.data,"base64");
    if (!bytes.length || bytes.length > CHUNK_BYTES || bytes.toString("base64") !== parsed.data.data) return reply.code(400).send({ error: "Invalid chunk encoding." });
    try {
      const result = await query<{ received: number }>(`UPDATE cf_backup_imports SET archive=archive||$3::bytea
        WHERE id=$1 AND actor_id=$2 AND expires_at>now() AND octet_length(archive)=$4
        AND octet_length(archive)+octet_length($3::bytea)<=expected_size RETURNING octet_length(archive) AS received`,
        [id.data,req.authUser!.sub,bytes,parsed.data.offset]);
      if (!result.rowCount) return reply.code(409).send({ error: "Unexpected import offset or expired upload." });
      return reply.send(result.rows[0]);
    } catch (error) { return failure(reply,error); }
  });
  app.delete(endpoint + "/import/:id", access, async (req, reply) => {
    const id = idSchema.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error:"Invalid import ID." });
    await query("DELETE FROM cf_backup_imports WHERE id=$1 AND actor_id=$2", [id.data,req.authUser!.sub]);
    return reply.send({ cancelled:true });
  });
  app.post(endpoint + "/import/:id/finish", writeAccess, async (req, reply) => {
    const id = idSchema.safeParse((req.params as { id: string }).id);
    const parsed = pass.safeParse(req.body);
    if (!id.success || !parsed.success) return reply.code(400).send({ error:"Enter the backup passphrase." });
    try {
      // Consume the complete upload exactly once. A bad file creates no history row.
      const data = (await query<{ archive: Buffer }>(`DELETE FROM cf_backup_imports WHERE id=$1 AND actor_id=$2 AND expires_at>now()
        AND octet_length(archive)=expected_size RETURNING archive`, [id.data,req.authUser!.sub])).rows[0];
      if (!data) return reply.code(409).send({ error:"Import is incomplete or expired." });
      return reply.code(201).send(await importBackup(data.archive,parsed.data.passphrase,req.authUser!.sub));
    } catch (error) { return failure(reply,error); }
  });
}
