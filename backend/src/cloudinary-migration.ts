import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool, query } from "./db/pool.js";
import { env } from "./config/env.js";
import { activeCloudinary, recordCloudinaryAsset } from "./cloudinary-media.js";
import { CloudinaryError, cloudinaryImageMime, hashBytes, uploadVerifiedImage } from "./utils/cloudinary-client.js";
import { canonicalMime, verifyUpload, UploadSecurityError, type UploadScanner } from "./utils/upload-security.js";
import { fileLimit } from "./utils/upload-contracts.js";
import { invalidateNextCache } from "./utils/revalidate.js";
import { cache } from "./cache/redis.js";

const extensions: Record<string, string> = { png:"image/png", jpg:"image/jpeg", jpeg:"image/jpeg", webp:"image/webp", avif:"image/avif", gif:"image/gif", ico:"image/x-icon" };
class MigrationSkip extends Error {}
type Item = { media_id: number; source_url: string; name: string; attempts: number; backup_sha256: string | null };
type MediaSource = { id: number; name: string; url: string; type: string; cloudinary_verified_at: Date | null; file_id: string | null;
  mime_type: string | null; content: Buffer | null; owner_id: string | null; scan_verified_at: Date | null; metadata: Record<string, unknown> };
// Only exact, known image-valued columns are rewritten, never arbitrary HTML or settings JSON.
const referenceSources = [
  ["posts","featured_image"],["posts","og_image"],["pages","featured_image"],["pages","og_image"],
  ["categories","image_url"],["users","avatar_url"]
] as const;
const brandingKeys=["logo_url","dark_logo_url","favicon_url","dark_favicon_url"];
const legacyReferencesSql=referenceSources.map(([table,column])=>"SELECT "+column+" AS url FROM "+table).join(" UNION ")+
  " UNION SELECT value #>> '{}' AS url FROM settings WHERE key=ANY($1::text[]) AND NOT is_encrypted AND jsonb_typeof(value)='string'";
async function snapshotReferences(url:string) {
  const select=referenceSources.map(([table,column])=>"SELECT '"+table+"' AS table_name,'"+column+"' AS field,id::text AS record_id FROM "+table+" WHERE "+column+"=$1")
    .join(" UNION ALL ")+" UNION ALL SELECT 'settings','value',key FROM settings WHERE key=ANY($2::text[]) AND NOT is_encrypted AND value=to_jsonb($1::text)";
  return (await query(select,[url,brandingKeys])).rows;
}
async function updateExactReferences(client: import("pg").PoolClient,oldUrl:string,newUrl:string) {
  if(oldUrl===newUrl)return;
  for(const [table,column] of referenceSources)await client.query("UPDATE "+table+" SET "+column+"=$2 WHERE "+column+"=$1",[oldUrl,newUrl]);
  await client.query("UPDATE settings SET value=to_jsonb($2::text),updated_at=NOW() WHERE key=ANY($3::text[]) AND NOT is_encrypted AND value=to_jsonb($1::text)",[oldUrl,newUrl,brandingKeys]);
}

const sourceSql = `SELECT m.id,m.name,m.url,m.type,m.cloudinary_verified_at,f.id AS file_id,f.mime_type,f.content,f.owner_id,f.scan_verified_at,to_jsonb(m) AS metadata
  FROM media m LEFT JOIN media_file_contents f ON f.media_id=m.id WHERE m.id=$1`;
const pathInside = (root: string, candidate: string) => {
  const relative = path.relative(root,candidate);
  return relative !== "" && !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep);
};
export function localImagePath(value: string, origin = env.NEXT_PUBLIC_SITE_URL) {
  try {
    // Only registered, same-site /images or /uploads paths; never fetch arbitrary URLs.
    const url = new URL(value, origin);
    if (url.origin !== new URL(origin).origin || url.username || url.password || !/^\/(images|uploads)\//.test(url.pathname) ||
        /[\\\u0000-\u001f]|(?:^|\/)\.\.(?:\/|$)/.test(decodeURIComponent(value))) return undefined;
    const parts = url.pathname.split("/").slice(1).map(decodeURIComponent);
    if (parts.some(p => !p || p === "." || p === ".." || /[\\/:\u0000-\u001f]/.test(p))) return undefined;
    const ext = path.extname(parts.at(-1)!).slice(1).toLowerCase();
    return extensions[ext] ? { parts, mime: extensions[ext]! } : undefined;
  } catch { return undefined; }
}
async function localSource(url: string) {
  const local = localImagePath(url);
  if (!local) throw new MigrationSkip("External, unsupported, or unregistered local image path; original reference retained.");
  const roots = [process.env.CONTENTFLOW_LEGACY_MEDIA_ROOT, fileURLToPath(new URL("../../public/",import.meta.url)), fileURLToPath(new URL("../storage/",import.meta.url))].filter((p): p is string => !!p);
  for (const root of roots) {
    try {
      const realRoot = await fs.realpath(root);
      const candidate = await fs.realpath(path.join(realRoot,...local.parts));
      if (!pathInside(realRoot,candidate)) continue;
      const stat = await fs.stat(candidate);
      if (!stat.isFile() || stat.size < 1 || stat.size > fileLimit) continue;
      const bytes = await fs.readFile(candidate);
      if (bytes.length > fileLimit || !bytes.length) continue;
      return { bytes, mime: local.mime };
    } catch { /* Try another configured root; do not expose machine paths. */ }
  }
  throw new CloudinaryError(409,"Local image is unavailable in the configured media roots or exceeds 10 MB; original retained.");
}
async function sourceBytes(media: MediaSource) {
  if (media.content && media.mime_type) {
    const mime = canonicalMime(media.mime_type);
    if (!cloudinaryImageMime(mime)) throw new MigrationSkip("Unsupported legacy image format; original retained.");
    return { bytes: media.content, mime };
  }
  return localSource(media.url);
}
export async function migrationProgress(id?: string) {
  const job = (await query<{ id: string; cloud_name: string; created_at: Date }>(
    "SELECT id,cloud_name,created_at FROM cf_cloudinary_migration_jobs " + (id ? "WHERE id=$1" : "ORDER BY created_at DESC LIMIT 1"), id ? [id] : [])).rows[0];
  if (!job) return { job: null };
  const states = (await query<{ state: string; count: number }>("SELECT state,count(*)::int AS count FROM cf_cloudinary_migration_items WHERE job_id=$1 GROUP BY state", [job.id])).rows;
  const counts = {pending:0,processing:0,succeeded:0,failed:0,skipped:0};
  for (const row of states) counts[row.state as keyof typeof counts] = row.count;
  const items = (await query(`SELECT media_id,name,state,attempts,error,last_attempt_at,(backup_bytes IS NOT NULL) AS backed_up
    FROM cf_cloudinary_migration_items WHERE job_id=$1 AND state IN ('processing','failed','skipped','succeeded')
    ORDER BY (state='failed') DESC,last_attempt_at DESC NULLS LAST,media_id DESC LIMIT 100`,[job.id])).rows;
  return { job: { ...job, counts, total:Object.values(counts).reduce((a,b)=>a+b,0), items } };
}
export async function startMigration(actor: string) {
  const config = await activeCloudinary();
  if (!config) throw new CloudinaryError(409,"Enable and save a verified Cloudinary connection first.");
  const client=await pool.connect();
  let id:string=randomUUID();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(641082491)");
    const active=(await client.query<{id:string;cloud_name:string}>(`SELECT j.id,j.cloud_name FROM cf_cloudinary_migration_jobs j
      WHERE EXISTS(SELECT 1 FROM cf_cloudinary_migration_items i WHERE i.job_id=j.id AND state IN ('pending','processing')) ORDER BY created_at DESC LIMIT 1`)).rows[0];
    if(active) {
      if(active.cloud_name!==config.cloudName) throw new CloudinaryError(409,"An unfinished migration belongs to a different Cloudinary cloud. Restore that connection before continuing.");
      id=active.id;
    } else {
      await client.query("INSERT INTO cf_cloudinary_migration_jobs(id,cloud_name,created_by) VALUES($1,$2,$3)",[id,config.cloudName,actor]);
      await client.query(`INSERT INTO cf_cloudinary_migration_items(job_id,media_id,source_url,name)
        SELECT $1,id,url,name FROM media WHERE type='image' AND cloudinary_verified_at IS NULL ON CONFLICT DO NOTHING`,[id]);
      const refs=(await client.query<{url:string}>(`SELECT DISTINCT r.url FROM (${legacyReferencesSql}) r WHERE r.url IS NOT NULL AND r.url<>'' AND NOT EXISTS(SELECT 1 FROM media m WHERE m.url=r.url)`,[brandingKeys])).rows;
      const local=refs.map(row=>row.url).filter(url=>localImagePath(url));
      if(local.length)await client.query(`INSERT INTO cf_cloudinary_migration_items(job_id,media_id,source_url,name)
        SELECT $1,-ord::int,url,regexp_replace(url,'^.*/','') FROM unnest($2::text[]) WITH ORDINALITY AS r(url,ord) ON CONFLICT DO NOTHING`,[id,local]);
    }
    await client.query("COMMIT");
  } catch(error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
  return migrationProgress(id);
}
async function claim(id: string) {
  const client=await pool.connect();
  try {
    await client.query("BEGIN");
    const job=(await client.query<{cloud_name:string;created_by:string}>("SELECT cloud_name,created_by FROM cf_cloudinary_migration_jobs WHERE id=$1 FOR UPDATE",[id])).rows[0];
    if(!job) throw new CloudinaryError(409,"Migration job not found.");
    const config=await activeCloudinary(client);
    if(!config || config.cloudName!==job.cloud_name) throw new CloudinaryError(409,"Connect the original Cloudinary cloud to continue this job.");
    await client.query(`UPDATE cf_cloudinary_migration_items SET state='failed',error='Previous attempt was interrupted. Retry to resume safely.'
      WHERE job_id=$1 AND state='processing' AND last_attempt_at<NOW()-INTERVAL '5 minutes'`,[id]);
    const busy=(await client.query("SELECT 1 FROM cf_cloudinary_migration_items WHERE job_id=$1 AND state='processing' LIMIT 1",[id])).rowCount;
    let item: Item | undefined;
    if(!busy) {
      item=(await client.query<Item>(`UPDATE cf_cloudinary_migration_items SET state='processing',attempts=attempts+1,error=NULL,last_attempt_at=NOW()
        WHERE job_id=$1 AND media_id=(SELECT media_id FROM cf_cloudinary_migration_items WHERE job_id=$1 AND state='pending' ORDER BY media_id LIMIT 1)
        RETURNING media_id,source_url,name,attempts,backup_sha256`,[id])).rows[0];
    }
    await client.query("COMMIT");
    return {item, config, owner:job.created_by};
  } catch(error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}
export async function retryMigration(id:string) {
  const config=await activeCloudinary();
  const job=(await query<{cloud_name:string}>("SELECT cloud_name FROM cf_cloudinary_migration_jobs WHERE id=$1",[id])).rows[0];
  if(!job || !config || config.cloudName!==job.cloud_name) throw new CloudinaryError(409,"Connect the original Cloudinary cloud to retry.");
  await query("UPDATE cf_cloudinary_migration_items SET state='pending',error=NULL WHERE job_id=$1 AND state='failed'",[id]);
  return migrationProgress(id);
}
export async function processMigrationStep(id:string,scanner:UploadScanner,fetcher:typeof fetch=fetch) {
  const {item, config, owner}=await claim(id);
  if(!item) return migrationProgress(id);
  const params=[id,item.media_id,item.attempts];
  try {
    const unregistered=item.media_id<0;
    const media:MediaSource|undefined=unregistered ? {id:item.media_id,name:item.name,url:item.source_url,type:"image",cloudinary_verified_at:null,file_id:null,mime_type:null,content:null,owner_id:null,scan_verified_at:null,metadata:{name:item.name,url:item.source_url,type:"image"}} : (await query<MediaSource>(sourceSql,[item.media_id])).rows[0];
    if(!media || media.cloudinary_verified_at) throw new MigrationSkip("Image was already migrated or removed; no changes made.");
    if(media.type!=="image" || media.url!==item.source_url) throw new CloudinaryError(409,"Image reference changed since the migration was queued. Start a new migration for this image.");
    const source=await sourceBytes(media), digest=hashBytes(source.bytes);
    const refs=media.file_id?[]:await snapshotReferences(media.url);
    if(item.backup_sha256 && item.backup_sha256!==digest) throw new CloudinaryError(409,"Image contents changed since the backup; original retained.");
    // Commit an independent, durable backup BEFORE contacting Cloudinary.
    const backup=await query(`UPDATE cf_cloudinary_migration_items SET backup_bytes=COALESCE(backup_bytes,$4),backup_mime=COALESCE(backup_mime,$5),
      backup_metadata=COALESCE(backup_metadata,$6::jsonb),backup_sha256=COALESCE(backup_sha256,$7)
      WHERE job_id=$1 AND media_id=$2 AND attempts=$3 AND state='processing'`,[...params,source.bytes,source.mime,JSON.stringify({media:media.metadata,references:refs}),digest]);
    if(!backup.rowCount) throw new CloudinaryError(409,"Migration attempt changed. Original retained.");
    const extension=Object.entries(extensions).find(([,mime])=>mime===source.mime)?.[0] ?? "png";
    const verified=await verifyUpload("migration-"+item.media_id+"."+extension,source.mime,source.bytes,scanner);
    const remote=await uploadVerifiedImage(config,verified.bytes,verified.mime,verified.filename,unregistered?"migration-local-"+hashBytes(Buffer.from(media.url)).slice(0,20):"migration-"+item.media_id,fetcher);
    // Lock and recheck original bytes/URL before changing delivery or the library record.
    const client=await pool.connect();
    try {
      await client.query("BEGIN");
      const lock=(await client.query("SELECT 1 FROM cf_cloudinary_migration_items WHERE job_id=$1 AND media_id=$2 AND attempts=$3 AND state='processing' FOR UPDATE",params)).rowCount;
      const current=unregistered?media:(await client.query<MediaSource>(sourceSql+" FOR UPDATE OF m",[item.media_id])).rows[0];
      if(!lock || !current || current.cloudinary_verified_at || current.url!==media.url ||
        hashBytes((await sourceBytes(current)).bytes)!==digest) throw new CloudinaryError(409,"Image changed while uploading. Original retained.");
      let mediaId=item.media_id;
      if(unregistered) {
        // A new library record is created only after the original has been backed up and Cloudinary verified.
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["cloudinary-legacy:"+media.url]);
        if((await client.query("SELECT 1 FROM media WHERE url=$1",[media.url])).rowCount)throw new CloudinaryError(409,"A library entry was created concurrently; start another migration.");
        mediaId=(await client.query<{id:number}>("INSERT INTO media(name,type,folder,size,url) VALUES($1,'image','Migrated', $2,$3) RETURNING id",[media.name.slice(0,255),Math.max(1,Math.round(verified.bytes.length/1024))+" KB",media.url])).rows[0]!.id;
      }
      if(!current.file_id) {
        const fileId=randomUUID();
        await client.query("INSERT INTO media_file_contents(id,media_id,mime_type,content,owner_id,scan_verified_at) VALUES($1,$2,$3,$4,$5,NOW())",[fileId,mediaId,verified.mime,verified.bytes,owner]);
        // Old static files are never deleted; legacy references keep working.
        await client.query("UPDATE media SET url=$2,width=COALESCE(width,$3),height=COALESCE(height,$4) WHERE id=$1",[mediaId,"/api/media/files/"+fileId,verified.width??null,verified.height??null]);
        await updateExactReferences(client,media.url,"/api/media/files/"+fileId);
      } else if (!current.scan_verified_at) {
        // Legacy unscanned bytes are safely replaced by verified bytes; the original backup remains immutable.
        await client.query("UPDATE media_file_contents SET content=$2,mime_type=$3,scan_verified_at=NOW() WHERE id=$1",[current.file_id,verified.bytes,verified.mime]);
      }
      await recordCloudinaryAsset(client,mediaId,remote);
      await client.query("UPDATE cf_cloudinary_migration_items SET state='succeeded',error=NULL WHERE job_id=$1 AND media_id=$2 AND attempts=$3",params);
      await client.query("COMMIT");
    } catch(error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
    try { await cache.bumpVersion(); await invalidateNextCache({scope:"media"}); } catch { /* Successful migration remains committed. */ }
  } catch(error) {
    const skipped=error instanceof MigrationSkip;
    const message=error instanceof CloudinaryError || error instanceof UploadSecurityError || skipped ? (error as Error).message : "Migration could not complete. Original files and references were retained.";
    await query("UPDATE cf_cloudinary_migration_items SET state=$4,error=$5 WHERE job_id=$1 AND media_id=$2 AND attempts=$3 AND state='processing'",[...params,skipped?"skipped":"failed",message]);
  }
  return migrationProgress(id);
}

