import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "./db/pool.js";
import { BackupError, type Backup, digest, encodeBackup, decodeBackup, isBackupPath, manifestOf, MAX_PAYLOAD_BYTES, orderTables } from "./backup-format.js";

const excluded = ["schema_migrations", "cf_backup_history", "cf_backup_imports"];
const transient = new Set(["refresh_tokens", "media_upload_sessions", "google_oauth_attempts", "cms_email_oauth_states", "instagram_oauth_attempt"]);
const lockId = 641082490;
const ident = (name: string) => '"' + name.replace(/"/g, '""') + '"';
const qualified = (name: string) => "public." + ident(name);
type Column = { name: string; type: string; nullable: boolean; identity: string; generated: string; default_value: string | null };
type Table = { name: string; columns: Column[] };
type ForeignKey = { child: string; parent: string; definition: string; kind: string };
type Sequence = { name: string; table: string; column: string; increment: string; min: string; max: string };
type Catalog = { tables: Table[]; constraints: ForeignKey[]; sequences: Sequence[]; hash: string };

async function catalog(db: PoolClient): Promise<Catalog> {
  const rows = (await db.query<{ table_name: string } & Column>(`
    SELECT c.relname AS table_name, a.attname AS name, format_type(a.atttypid,a.atttypmod) AS type,
      NOT a.attnotnull AS nullable,a.attidentity AS identity,a.attgenerated AS generated,
      pg_get_expr(ad.adbin,ad.adrelid) AS default_value
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    LEFT JOIN pg_attrdef ad ON ad.adrelid=c.oid AND ad.adnum=a.attnum
    WHERE n.nspname='public' AND c.relkind='r' AND NOT (c.relname=ANY($1::text[]))
    ORDER BY c.relname,a.attnum`, [excluded])).rows;
  const map = new Map<string, Column[]>();
  for (const { table_name, ...column } of rows) {
    const cols = map.get(table_name) ?? []; cols.push(column); map.set(table_name, cols);
  }
  const tables = [...map].map(([name, columns]) => ({ name, columns }));
  if (!tables.length || !map.has("users")) throw new BackupError("CMS schema is unavailable.", 409);
  if (tables.some(t => !/^[a-z_][a-z0-9_]{0,62}$/.test(t.name))) throw new BackupError("Unsupported table name in database.", 409);
  const constraints = (await db.query<ForeignKey>(`
    SELECT child.relname AS child,COALESCE(parent.relname,'') AS parent,
      pg_get_constraintdef(c.oid) AS definition,c.contype AS kind
    FROM pg_constraint c JOIN pg_class child ON child.oid=c.conrelid
    JOIN pg_namespace n ON n.oid=child.relnamespace
    LEFT JOIN pg_class parent ON parent.oid=c.confrelid
    WHERE n.nspname='public' AND child.relname=ANY($1::text[]) AND c.contype IN ('f','p','u','c','x')
    ORDER BY child.relname,c.conname`, [tables.map(t => t.name)])).rows;
  const sequences = (await db.query<Sequence>(`
    SELECT seq.relname AS name,tab.relname AS "table",a.attname AS "column",
      s.seqincrement::text AS increment,s.seqmin::text AS min,s.seqmax::text AS max
    FROM pg_class seq JOIN pg_namespace n ON n.oid=seq.relnamespace
    JOIN pg_sequence s ON s.seqrelid=seq.oid
    JOIN pg_depend d ON d.objid=seq.oid AND d.classid='pg_class'::regclass AND d.refclassid='pg_class'::regclass AND d.deptype IN ('a','i')
    JOIN pg_class tab ON tab.oid=d.refobjid
    JOIN pg_attribute a ON a.attrelid=tab.oid AND a.attnum=d.refobjsubid
    WHERE n.nspname='public' AND tab.relname=ANY($1::text[]) ORDER BY seq.relname`, [tables.map(t => t.name)])).rows;
  const hash = digest(JSON.stringify({ tables, constraints, sequences }));
  return { tables, constraints, sequences, hash };
}

const sourceRoot = fileURLToPath(new URL("../../", import.meta.url));
const roots = ["app", "components", "lib", "public", "scripts", "services", "backend/src", "backend/api", "backend/scripts", "backend/tests", "tests", "docs"];
const rootFiles = ["package.json", "package-lock.json", "next.config.ts", "tsconfig.json", "middleware.ts", "eslint.config.mjs", "backend/package.json", "backend/package-lock.json", "backend/tsconfig.json"];
export async function sourceSnapshot(root = sourceRoot): Promise<Backup["source"]> {
  const files: Backup["source"] = [];
  let bytes = 0;
  const base = await fs.realpath(root);
  async function add(rel: string) {
    const full = path.resolve(base, rel);
    if (!full.startsWith(base + path.sep)) throw new BackupError("Unsafe backup source path.");
    let stat;
    try { stat = await fs.lstat(full); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    if (stat.isSymbolicLink()) return;
    const real = await fs.realpath(full);
    if (!real.startsWith(base + path.sep)) throw new BackupError("Unsafe backup source path.");
    if (stat.isDirectory()) {
      if (!isBackupPath(rel + "/placeholder")) return;
      for (const entry of (await fs.readdir(full)).sort()) await add(rel + "/" + entry);
      return;
    }
    if (!stat.isFile() || !isBackupPath(rel)) return;
    bytes += stat.size;
    if (files.length >= 20000 || bytes > MAX_PAYLOAD_BYTES / 2) throw new BackupError("Website source exceeds the backup size limit.", 413);
    const content = await fs.readFile(full);
    if (content.length !== stat.size) throw new BackupError("A source file changed during backup. Retry.", 409);
    files.push({ path: rel, bytes: content.length, sha256: digest(content), data: content.toString("base64") });
  }
  for (const rel of [...roots, ...rootFiles]) await add(rel);
  if (!files.some(file => file.path === "package.json") || !files.some(file => file.path.startsWith("app/")) || !files.some(file => file.path.startsWith("backend/src/"))) throw new BackupError("Complete website source is not available on this server. Run backup from the local project checkout.", 409);
  return files.sort((a,b) => a.path.localeCompare(b.path));
}

// Database-owned media bytes and private uploaded files are in the snapshot. Old
// provider-hosted files must not be silently omitted from a "complete" archive.
async function assertManagedMedia(db: PoolClient) {
  const publicMedia = await db.query<{ missing: string }>(`
    SELECT count(*)::text AS missing FROM media m
    WHERE (m.url LIKE '/api/media/files/%' OR m.url ~* '^https?://[^/]+/media/[0-9a-f-]{36}[.]')
      AND NOT EXISTS(SELECT 1 FROM media_file_contents f WHERE f.media_id=m.id)`);
  const hasPrivate = (await db.query<{ present: boolean }>("SELECT to_regclass('public.form_private_uploads') IS NOT NULL AS present")).rows[0]?.present;
  const privateMedia = await db.query<{ missing: string }>(hasPrivate ? `
    SELECT count(*)::text AS missing FROM form_submission_files f WHERE f.file_url LIKE '/api/admin/forms/files/%'
      AND NOT EXISTS(SELECT 1 FROM form_private_uploads u WHERE u.submission_id=f.submission_id
        AND f.file_url LIKE '/api/admin/forms/files/'||u.id::text||'.%')` :
    "SELECT count(*)::text AS missing FROM form_submission_files WHERE file_url LIKE '/api/admin/forms/files/%'");
  if (Number(publicMedia.rows[0]?.missing ?? 0) + Number(privateMedia.rows[0]?.missing ?? 0) > 0) throw new BackupError("Legacy provider-hosted media must be migrated to database storage before a complete backup can be created. No partial backup was saved.", 409);
}


async function transaction<T>(fn: (db: PoolClient) => Promise<T>, readSnapshot = false) {
  const db = await pool.connect();
  try {
    await db.query(readSnapshot ? "BEGIN ISOLATION LEVEL REPEATABLE READ" : "BEGIN");
    await db.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='120s'; SET LOCAL row_security=off");
    await db.query("SELECT pg_advisory_xact_lock($1)", [lockId]);
    // Coordinate schema changes with the existing migration runner.
    await db.query("SELECT pg_advisory_xact_lock(641082472)");
    const result = await fn(db);
    await db.query("COMMIT");
    return result;
  } catch (error) { await db.query("ROLLBACK").catch(() => {}); throw error; }
  finally { db.release(); }
}

async function takeSnapshot(db: PoolClient, shape: Catalog, source: Backup["source"]): Promise<Backup> {
  await assertManagedMedia(db);
  const tables: Backup["tables"] = [];
  let total = source.reduce((sum, f) => sum + f.data.length, 0);
  for (const table of shape.tables) {
    const { rows: [data] } = await db.query<{ count: string; rows: string }>(
      `SELECT count(*)::text AS count,COALESCE(jsonb_agg(to_jsonb(t)),'[]'::jsonb)::text AS rows FROM ${qualified(table.name)} t`);
    if (!data) throw new BackupError("Database snapshot failed.", 503);
    total += Buffer.byteLength(data.rows);
    if (total > MAX_PAYLOAD_BYTES * 0.8) throw new BackupError("Database and source exceed the supported backup size limit.", 413);
    tables.push({ name: table.name, count: Number(data.count), rows: data.rows });
  }
  const sequences: Backup["sequences"] = [];
  for (const seq of shape.sequences) {
    const { rows: [state] } = await db.query<{ last: string; called: boolean }>(`SELECT last_value::text AS last,is_called AS called FROM ${qualified(seq.name)}`);
    const increment = BigInt(seq.increment);
    if (!state || increment <= 0n) throw new BackupError("Unsupported sequence configuration.", 409);
    const next = BigInt(state.last) + (state.called ? increment : 0n);
    if (next > BigInt(seq.max)) throw new BackupError("A database sequence is exhausted.", 409);
    sequences.push({ name: seq.name, next: String(next) });
  }
  return { format: "contentflow-backup-v1", createdAt: new Date().toISOString(), schemaHash: shape.hash, tables, sequences, source };
}

export async function validateAgainstDatabase(db: PoolClient, backup: Backup) {
  const current = await catalog(db);
  if (backup.schemaHash !== current.hash) throw new BackupError("Backup schema differs from this installation. Apply the matching application version and migrations first.", 409);
  if (backup.tables.length !== current.tables.length || backup.sequences.length !== current.sequences.length) throw new BackupError("Backup manifest is incomplete.");
  const byName = new Map(backup.tables.map(t => [t.name, t]));
  for (const table of current.tables) {
    const data = byName.get(table.name);
    if (!data) throw new BackupError("A required database table is missing.");
    const columnNames = table.columns.map(c => c.name);
    const result = await db.query<{ invalid: boolean }>(`
      SELECT EXISTS(SELECT 1 FROM jsonb_array_elements($1::jsonb) r
        WHERE (SELECT count(*) FROM jsonb_object_keys(r))<>$2
          OR NOT (r ?& $3::text[])) AS invalid`, [data.rows, columnNames.length, columnNames]);
    if (result.rows[0]?.invalid) throw new BackupError("Backup has incompatible table columns.");
    // Force every value through PostgreSQL's real data types before any writes.
    await db.query(`SELECT count(*) FROM jsonb_populate_recordset(NULL::${qualified(table.name)},$1::jsonb)`, [data.rows]);
  }
  const sequences = new Map(backup.sequences.map(s => [s.name, s.next]));
  for (const seq of current.sequences) {
    const next = sequences.get(seq.name);
    if (next === undefined || BigInt(next) < BigInt(seq.min) || BigInt(next) > BigInt(seq.max)) throw new BackupError("Backup sequence state is invalid.");
  }
  const users = byName.get("users")!;
  const admin = await db.query("SELECT 1 FROM jsonb_array_elements($1::jsonb) r WHERE r->>'role'='admin' AND r->>'status'='active' AND length(coalesce(r->>'password_hash',''))>0 LIMIT 1", [users.rows]);
  if (!admin.rowCount) throw new BackupError("Backup has no active administrator. Restore refused.", 409);
  orderTables(current.tables.map(t => t.name), current.constraints.filter(c => c.kind === "f"));
  return current;
}

async function saveHistory(db: PoolClient, backup: Backup, bytes: Buffer, kind: "manual"|"imported"|"safety") {
  const id = randomUUID();
  const manifest = manifestOf(backup);
  await db.query("INSERT INTO cf_backup_history(id,kind,archive,size_bytes,manifest) VALUES ($1,$2,$3,$4,$5::jsonb)", [id, kind, bytes, bytes.length, JSON.stringify(manifest)]);
  return { id, kind, manifest, sizeBytes: bytes.length };
}
async function audit(db: PoolClient, actor: string, action: string, id: string) {
  await db.query("INSERT INTO audit_logs(user_id,action,entity_type,entity_id,details) VALUES ((SELECT id FROM users WHERE id=$1),$2,'backup',$3,'{}'::jsonb)", [actor, action, id]);
}

export async function createBackup(passphrase: string, actor: string) {
  const source = await sourceSnapshot();
  return transaction(async db => {
    const backup = await takeSnapshot(db, await catalog(db), source);
    const bytes = await encodeBackup(backup, passphrase);
    const record = await saveHistory(db, backup, bytes, "manual");
    await audit(db, actor, "backup.create", record.id);
    return record;
  }, true);
}

export async function importBackup(bytes: Buffer, passphrase: string, actor: string) {
  const backup = await decodeBackup(bytes, passphrase);
  return transaction(async db => {
    await validateAgainstDatabase(db, backup);
    const record = await saveHistory(db, backup, bytes, "imported");
    await audit(db, actor, "backup.import", record.id);
    return record;
  });
}

async function verifyLocalUploads(backup: Backup) {
  const uploads = backup.source.filter(f => f.path.startsWith("public/uploads/"));
  if (!uploads.length) return;
  const base = await fs.realpath(sourceRoot);
  for (const file of uploads) {

    const full = path.resolve(base, file.path);
    try {
      const info = await fs.lstat(full);
      const real = await fs.realpath(full);
      if (!info.isFile() || info.isSymbolicLink() || !real.startsWith(base + path.sep) || digest(await fs.readFile(full)) !== file.sha256) throw new Error();
    } catch { throw new BackupError("A legacy local upload differs or is missing. Recover the archived file into the matching installation before restoring.", 409); }
  }
}

export async function restoreBackup(id: string, passphrase: string, actor: string) {
  // Read and authenticate the archive before attempting to lock or replace data.
  const record = (await pool.query<{ archive: Buffer }>("SELECT archive FROM cf_backup_history WHERE id=$1", [id])).rows[0];
  if (!record) throw new BackupError("Backup not found.", 404);
  const target = await decodeBackup(record.archive, passphrase);
  await verifyLocalUploads(target);
  const source = await sourceSnapshot();
  return transaction(async db => {
    const exists = await db.query("SELECT 1 FROM cf_backup_history WHERE id=$1 FOR UPDATE", [id]);
    if (!exists.rowCount) throw new BackupError("Backup not found.", 404);
    const shape = await validateAgainstDatabase(db, target);
    const names = shape.tables.map(t => t.name);
    await db.query("LOCK TABLE " + names.map(qualified).join(",") + " IN ACCESS EXCLUSIVE MODE");
    // Re-check under the lock and capture the exact pre-restore state. The history
    // record and replacement commit together; any error rolls the entire operation back.
    const locked = await validateAgainstDatabase(db, target);
    if (locked.hash !== shape.hash) throw new BackupError("Schema changed during restore. Retry.", 409);
    const safety = await takeSnapshot(db, locked, source);
    const safetyRecord = await saveHistory(db, safety, await encodeBackup(safety, passphrase), "safety");
    const ordered = orderTables(names, shape.constraints.filter(c => c.kind === "f"));
    const data = new Map(target.tables.map(t => [t.name, t]));
    // No CASCADE or disabled triggers. Every affected table belongs to the reviewed snapshot.
    await db.query("TRUNCATE " + names.map(qualified).join(",") + " RESTART IDENTITY");
    for (const name of ordered) {
      if (transient.has(name)) continue; // Never reactivate stale login/upload/OAuth sessions.
      const table = shape.tables.find(t => t.name === name)!;
      const cols = table.columns.filter(c => !c.generated);
      const columnList = cols.map(c => ident(c.name)).join(",");
      const selects = cols.map(c => "r." + ident(c.name)).join(",");
      const override = cols.some(c => c.identity === "a") ? " OVERRIDING SYSTEM VALUE" : "";
      const result = await db.query(`INSERT INTO ${qualified(name)} (${columnList})${override} SELECT ${selects} FROM jsonb_populate_recordset(NULL::${qualified(name)},$1::jsonb) r`, [data.get(name)!.rows]);
      if (result.rowCount !== data.get(name)!.count) throw new BackupError("Restore row count validation failed.", 409);
    }
    const saved = new Map(target.sequences.map(s => [s.name, BigInt(s.next)]));
    for (const seq of shape.sequences) {
      const max = (await db.query<{ maximum: string | null }>(`SELECT max(${ident(seq.column)})::text AS maximum FROM ${qualified(seq.table)}`)).rows[0]?.maximum;
      let next = saved.get(seq.name)!;
      if (max !== null && max !== undefined) {
        const after = BigInt(max) + BigInt(seq.increment);
        if (after > next) next = after;
      }
      if (next > BigInt(seq.max)) throw new BackupError("Restored sequence would overflow.", 409);
      // ALTER SEQUENCE RESTART is transactional; setval is not.
      await db.query(`ALTER SEQUENCE ${qualified(seq.name)} RESTART WITH ${next.toString()}`);
    }
    if (names.includes("site_email_outbox")) await db.query("UPDATE site_email_outbox SET status='review',lease_expires_at=NULL WHERE status IN ('queued','sending','deferred')");
    if (names.includes("newsletter_campaign_jobs")) await db.query("UPDATE newsletter_campaign_jobs SET status='review',lease_expires_at=NULL WHERE status IN ('queued','sending','deferred')");
    await db.query("INSERT INTO audit_logs(user_id,action,entity_type,entity_id,details) VALUES (NULL,'backup.restore','backup',$1,jsonb_build_object('previousActorId',$2::text,'safetyBackupId',$3::text))", [id,actor,safetyRecord.id]);
    return { safetyBackupId: safetyRecord.id, restoredTables: ordered.length, requiresSignIn: true };
  });
}
