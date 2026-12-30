
import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { z } from "zod";
import { pool, query } from "../db/pool.js";
import { transferNewImage, recordCloudinaryAsset, clearCloudinaryAsset, cloudinaryDelivery } from "../cloudinary-media.js";
import { CloudinaryError } from "../utils/cloudinary-client.js";
import { authenticate, requireRole } from "../plugins/auth.js";
import { mediaTypes, fileLimit } from "../utils/upload-contracts.js";
import { expectedExtension, verifyUpload, scanUpload, sanitizeLegacySvg, UploadSecurityError, uploadOwnerQuota, uploadPendingQuota, type UploadScanner } from "../utils/upload-security.js";

const mimeTypes = new Map([...mediaTypes, ["image/x-icon", "ico"], ["image/vnd.microsoft.icon", "ico"]]);
const mediaAccess = { preHandler: [authenticate, requireRole(["admin", "editor", "author"])] };
const metadata = z.strictObject({
  filename: z.string().min(1).max(200), folder: z.string().max(100).default("Uploads"),
  alt_text: z.string().max(255).default(""), title: z.string().max(255).default(""),
  description: z.string().max(1000).default(""), caption: z.string().max(500).default(""),
  width: z.number().int().positive().nullable().optional(), height: z.number().int().positive().nullable().optional()
});
const replacementId = z.number().int().min(1).max(2147483647);
const uploadDetails = metadata.extend({ replace_id: replacementId.optional() });
const startSchema = uploadDetails.extend({ mime: z.string().max(100), size: z.number().int().positive().max(fileLimit) });
const chunkSchema = z.strictObject({ offset: z.number().int().nonnegative(), data: z.string().min(4).max(1_400_000) });
const idSchema = z.uuid();
const publicPath = "/api/media/files/";
const chunkLimit = 1024 * 1024;

function decode(data: string): Buffer | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length % 4) return null;
  const bytes = Buffer.from(data, "base64");
  return bytes.toString("base64") === data ? bytes : null;
}

async function persist(client: PoolClient, id: string, details: z.infer<typeof metadata>, mime: string, bytes: Buffer, owner: string) {
  const ext = mimeTypes.get(mime)!;
  const type = kind(mime);
  const label = bytes.length >= 1024 * 1024 ? (bytes.length / (1024 * 1024)).toFixed(1) + " MB" : Math.max(1, Math.round(bytes.length / 1024)) + " KB";
  const filename = details.filename.replace(/[^a-z0-9._-]/gi, "-").slice(0, 180) || "upload." + ext;
  const remote = await transferNewImage(client, mime, bytes, filename, id);
  const media = (await client.query(
    `INSERT INTO media (name, type, folder, size, url, alt_text, title, description, caption, width, height)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [filename, type, details.folder, label, publicPath + id, details.alt_text,
      details.title || filename.replace(/\.[^.]+$/, ""), details.description, details.caption,
      details.width ?? null, details.height ?? null]
  )).rows[0];
  await client.query("INSERT INTO media_file_contents (id, media_id, mime_type, content, owner_id, scan_verified_at) VALUES ($1,$2,$3,$4,$5,NOW())", [id, media.id, mime, bytes, owner]);
  return remote ? recordCloudinaryAsset(client, media.id, remote) : media;
}

async function enforceMediaQuota(client: PoolClient, owner: string, incoming: number, session?: string, replacing?: number) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["media-quota:" + owner]);
  const { rows: [quota] } = await client.query<{ stored: string; pending: string; sessions: string; files: string }>(
    "SELECT COALESCE((SELECT sum(octet_length(content)) FROM media_file_contents WHERE owner_id=$1 AND ($3::int IS NULL OR media_id<>$3)),0) AS stored, " +
    "COALESCE((SELECT sum(expected_size) FROM media_upload_sessions WHERE owner_id=$1 AND expires_at>NOW() AND ($2::uuid IS NULL OR id<>$2)),0) AS pending, " +
    "(SELECT count(*) FROM media_upload_sessions WHERE owner_id=$1 AND expires_at>NOW() AND ($2::uuid IS NULL OR id<>$2)) AS sessions, " +
    "(SELECT count(*) FROM media_file_contents WHERE owner_id=$1 AND ($3::int IS NULL OR media_id<>$3)) AS files",
    [owner, session ?? null, replacing ?? null]
  );
  if (!quota || Number(quota.stored) + Number(quota.pending) + incoming > uploadOwnerQuota ||
      Number(quota.pending) + incoming > uploadPendingQuota || Number(quota.sessions) >= 3 || Number(quota.files) >= 2000) {
    throw new UploadSecurityError(429, "Upload storage quota or concurrent upload limit exceeded.");
  }
}
export async function storeDatabaseMedia(details: z.infer<typeof metadata>, mime: string, bytes: Buffer, owner: string, scanner: UploadScanner = scanUpload) {
  const parsed = metadata.parse(details);
  const verified = await verifyUpload(parsed.filename, mime, bytes, scanner);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await enforceMediaQuota(client, owner, verified.bytes.length);
    const media = await persist(client, randomUUID(), {...parsed, filename:verified.filename,width:verified.width ?? null,height:verified.height ?? null}, verified.mime, verified.bytes, owner);
    await client.query("COMMIT");
    return media;
  } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}

class MediaReplaceError extends Error {
  constructor(message: string, readonly status: 404 | 409) { super(message); }
}

function kind(mime: string) {
  return mime.startsWith("image/") ? "image" : mime.startsWith("video/") ? "video" : mime.startsWith("audio/") ? "audio" : "document";
}

async function replaceMedia(client: PoolClient, assetId: number, uploadId: string, details: z.infer<typeof metadata>, mime: string, bytes: Buffer, owner: string) {
  const asset = (await client.query<{ type: string; url: string; cloudinary_url?: string | null }>("SELECT * FROM media WHERE id=$1 FOR UPDATE", [assetId])).rows[0];
  if (!asset) throw new MediaReplaceError("Media asset not found.", 404);
  const file = (await client.query<{ id: string; mime_type: string }>("SELECT id, mime_type FROM media_file_contents WHERE media_id=$1", [assetId])).rows[0];
  const type = kind(mime);
  if ((file ? kind(file.mime_type) : asset.type) !== type) throw new MediaReplaceError("Choose a replacement with the same media type.", 409);
  const label = bytes.length >= 1024 * 1024 ? (bytes.length / (1024 * 1024)).toFixed(1) + " MB" : Math.max(1, Math.round(bytes.length / 1024)) + " KB";
  const remote = await transferNewImage(client, mime, bytes, details.filename, uploadId);
  if (file) await client.query("UPDATE media_file_contents SET mime_type=$2, content=$3, owner_id=$4, scan_verified_at=NOW() WHERE id=$1", [file.id, mime, bytes, owner]);
  else await client.query("INSERT INTO media_file_contents (id, media_id, mime_type, content, owner_id, scan_verified_at) VALUES ($1,$2,$3,$4,$5,NOW())", [uploadId, assetId, mime, bytes, owner]);
  const replaced = (await client.query(
    "UPDATE media SET size=$2, url=$3, width=$4, height=$5, type=$6, name=$7 WHERE id=$1 RETURNING *",
    [assetId, label, file ? asset.url : publicPath + uploadId, details.width ?? null, details.height ?? null, type, details.filename]
  )).rows[0];
  return remote ? recordCloudinaryAsset(client, assetId, remote) : asset.cloudinary_url ? clearCloudinaryAsset(client, assetId) : replaced;
}

function byteRange(input: string, length: number): [number, number] | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(input);
  if (!match || (!match[1] && !match[2])) return null;
  const first = match[1] ? Number(match[1]) : undefined;
  const last = match[2] ? Number(match[2]) : undefined;
  if ((first !== undefined && !Number.isSafeInteger(first)) || (last !== undefined && !Number.isSafeInteger(last))) return null;
  const start = first ?? Math.max(0, length - (last ?? 0));
  const end = first === undefined || last === undefined ? length - 1 : Math.min(last, length - 1);
  return start < length && start <= end ? [start, end] : null;
}

export async function databaseMediaRoutes(app: FastifyInstance, { scanner = scanUpload }: { scanner?: UploadScanner } = {}) {
  app.post("/api/admin/media/db-upload/start", { ...mediaAccess, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const parsed = startSchema.safeParse(req.body);
    if (!parsed.success || !mimeTypes.has(parsed.data.mime) || !expectedExtension(parsed.data.filename, parsed.data.mime)) return reply.code(400).send({ error: "Choose a supported file with a matching extension, up to 10 MB. New SVG and legacy executable document formats are not allowed." });
    const { mime, size, ...details } = parsed.data;
    if (details.replace_id && !(await query("SELECT 1 FROM media WHERE id=$1", [details.replace_id])).rowCount) {
      return reply.code(404).send({ error: "Media asset not found." });
    }
    const id = randomUUID();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM media_upload_sessions WHERE expires_at < NOW() AND owner_id=$1", [req.authUser!.sub]);
      await enforceMediaQuota(client, req.authUser!.sub, size, undefined, details.replace_id);
      await client.query("INSERT INTO media_upload_sessions (id, owner_id, mime_type, expected_size, details) VALUES ($1,$2,$3,$4,$5)", [id, req.authUser!.sub, mime, size, JSON.stringify(details)]);
      await client.query("COMMIT");
      return reply.code(201).send({ id });
    } catch (error) {
      await client.query("ROLLBACK");
      if (error instanceof UploadSecurityError) return reply.code(error.status).send({error:error.message});
      throw error;
    } finally {client.release();}
  });

  app.patch("/api/admin/media/db-upload/:id", { ...mediaAccess, bodyLimit: 1_500_000 }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = chunkSchema.safeParse(req.body);
    if (!idSchema.safeParse(id).success || !parsed.success) return reply.code(400).send({ error: "Invalid upload chunk." });
    const bytes = decode(parsed.data.data);
    if (!bytes || bytes.length > chunkLimit) return reply.code(400).send({ error: "Invalid upload encoding." });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const session = (await client.query("SELECT * FROM media_upload_sessions WHERE id=$1 AND owner_id=$2 AND expires_at > NOW() FOR UPDATE", [id, req.authUser!.sub])).rows[0];
      if (!session) { await client.query("ROLLBACK"); return reply.code(404).send({ error: "Upload session expired. Please retry." }); }
      const retry = session.content.length === session.expected_size && parsed.data.offset + bytes.length === session.expected_size &&
        session.content.subarray(parsed.data.offset).equals(bytes);
      if (!retry && (parsed.data.offset !== session.content.length || session.content.length + bytes.length > session.expected_size)) {
        await client.query("ROLLBACK"); return reply.code(409).send({ error: "Unexpected upload offset or size." });
      }
      const content = retry ? session.content as Buffer : Buffer.concat([session.content, bytes]);
      if (content.length < session.expected_size) {
        await client.query("UPDATE media_upload_sessions SET content=$2 WHERE id=$1", [id, content]);
        await client.query("COMMIT"); return reply.send({ received: content.length });
      }
      const details = uploadDetails.parse(session.details);
      let verified;
      try { verified = await verifyUpload(details.filename, session.mime_type, content, scanner); }
      catch(error) {
        if (!(error instanceof UploadSecurityError)) throw error;
        // Scanner outages stay in private temporary storage; unsafe files are discarded.
        if (error.status === 503 || error.status === 429) await client.query("UPDATE media_upload_sessions SET content=$2 WHERE id=$1", [id,content]);
        else await client.query("DELETE FROM media_upload_sessions WHERE id=$1", [id]);
        await client.query("COMMIT");
        return reply.code(error.status).send({error:error.message});
      }
      await enforceMediaQuota(client, req.authUser!.sub, verified.bytes.length, id, details.replace_id);
      const sanitized = {...details, filename:verified.filename,width:verified.width??null,height:verified.height??null};
      const media = details.replace_id
        ? await replaceMedia(client, details.replace_id, id, sanitized, verified.mime, verified.bytes,req.authUser!.sub)
        : await persist(client, id, sanitized, verified.mime, verified.bytes,req.authUser!.sub);
      await client.query("DELETE FROM media_upload_sessions WHERE id=$1", [id]);
      await client.query("COMMIT");
      return reply.code(201).send({ received: content.length, media });
    } catch (error) {
      await client.query("ROLLBACK");
      if (error instanceof MediaReplaceError || error instanceof UploadSecurityError || error instanceof CloudinaryError) return reply.code(error.status).send({ error: error.message });
      throw error;
    } finally { client.release(); }
  });

  // File delivery exposes only public media bytes, never private attachments or the media record.
  app.get("/api/media/files/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!idSchema.safeParse(id).success) return reply.code(404).send({ error: "Media not found." });
    // The stable CMS URL continues to work for every existing post, page and image picker.
    // Download/range requests and ?local=1 retain the original verified database copy.
    const deliveryQuery = req.query as { download?: string; local?: string };
    if (deliveryQuery.download !== "1" && deliveryQuery.local !== "1" && !req.headers.range && !req.headers["if-none-match"]) {
      const remote = await cloudinaryDelivery(id);
      if (remote) return reply.header("Cache-Control", "public, max-age=0, must-revalidate").redirect(remote, 302);
    }
    const file = (await query<{ mime_type: string; content: Buffer; name: string }>(
      "SELECT f.mime_type, f.content, m.name FROM media_file_contents f JOIN media m ON m.id=f.media_id WHERE f.id=$1 AND f.scan_verified_at IS NOT NULL", [id]
    )).rows[0];
    if (!file) return reply.code(404).send({ error: "Media not found." });
    if(file.mime_type==="image/svg+xml"){try{file.content=sanitizeLegacySvg(file.content);}catch{return reply.code(404).send({error:"Media unavailable."});}}
    const download = (req.query as { download?: string }).download === "1";
    const inline = !download && kind(file.mime_type) !== "document";
    const etag = '"' + createHash("sha256").update(file.mime_type).update("\0").update(file.name).update("\0").update(file.content).digest("hex") + '"';
    reply.header("Cache-Control", "public, max-age=0, must-revalidate")
      .header("ETag", etag)
      .header("Accept-Ranges", "bytes")
      .header("Content-Security-Policy", file.mime_type === "application/pdf" ? "default-src 'none'; script-src 'none'; frame-ancestors 'self'" : "default-src 'none'; sandbox; style-src 'unsafe-inline'")
      .header("Cross-Origin-Resource-Policy", "cross-origin")
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Disposition", (inline ? "inline" : "attachment") + "; filename*=UTF-8''" + encodeURIComponent(file.name).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16)))
      .type(file.mime_type);
    const noChange = req.headers["if-none-match"]?.split(",").some(tag => tag.trim().replace(/^W\//, "") === etag || tag.trim() === "*");
    if (noChange) return reply.code(304).send();
    const range = req.headers.range;
    if (range && (!req.headers["if-range"] || req.headers["if-range"] === etag)) {
      const parsed = byteRange(range, file.content.length);
      if (!parsed) return reply.code(416).header("Content-Range", "bytes */" + file.content.length).send();
      const [start, end] = parsed;
      reply.code(206).header("Content-Range", "bytes " + start + "-" + end + "/" + file.content.length)
        .header("Content-Length", end - start + 1);
      return reply.send(Readable.from(file.content.subarray(start, end + 1)));
    }
    return reply.header("Content-Length", file.content.length).send(Readable.from(file.content));
  });
}
