import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import { z } from "zod";

export const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
export const MAX_PAYLOAD_BYTES = 256 * 1024 * 1024;
export const CHUNK_BYTES = 512 * 1024;
export const EXPORT_CHUNK_BYTES = 2 * 1024 * 1024;
const MAGIC = Buffer.from("CFBACKUP1\n");
const derive = promisify(scrypt);
const compress = promisify(gzip);
const decompress = promisify(gunzip);
const hash = /^[a-f0-9]{64}$/;
const tableName = /^[a-z_][a-z0-9_]{0,62}$/;
export const passphraseSchema = z.string().min(12).max(256);
const tableSchema = z.strictObject({ name: z.string().regex(tableName), count: z.number().int().nonnegative().max(10000000), rows: z.string().max(MAX_PAYLOAD_BYTES) });
const sourceSchema = z.strictObject({ path: z.string().min(1).max(400), bytes: z.number().int().nonnegative(), sha256: z.string().regex(hash), data: z.string() });
const sequenceSchema = z.strictObject({ name: z.string().regex(tableName), next: z.string().regex(/^-?\d{1,20}$/) });
export const backupSchema = z.strictObject({
  format: z.literal("contentflow-backup-v1"),
  createdAt: z.iso.datetime(),
  schemaHash: z.string().regex(hash),
  tables: z.array(tableSchema).min(1).max(256),
  sequences: z.array(sequenceSchema).max(512),
  source: z.array(sourceSchema).max(20000),
});
export type Backup = z.infer<typeof backupSchema>;
export const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
export class BackupError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
function unique<T>(items: T[], key: (item: T) => string) {
  return new Set(items.map(key)).size === items.length;
}
export function validatePayload(value: unknown): Backup {
  const result = backupSchema.safeParse(value);
  if (!result.success) throw new BackupError("Invalid or unsupported backup format.");
  const p = result.data;
  if (!unique(p.tables, t => t.name) || !unique(p.sequences, s => s.name) || !unique(p.source, f => f.path.toLowerCase())) throw new BackupError("Backup contains duplicate entries.");
  let bytes = 0;
  for (const f of p.source) {
    if (!isBackupPath(f.path)) throw new BackupError("Backup contains an unsafe source path.");
    const content = Buffer.from(f.data, "base64");
    if (content.toString("base64") !== f.data || content.length !== f.bytes || digest(content) !== f.sha256) throw new BackupError("Backup source file integrity check failed.");
    bytes += content.length;
    if (bytes > MAX_PAYLOAD_BYTES) throw new BackupError("Backup source limit exceeded.", 413);
  }
  for (const t of p.tables) {
    // The raw JSON is sent unchanged to PostgreSQL so bigint/decimal precision is preserved.
    let rows: unknown;
    try { rows = JSON.parse(t.rows); } catch { throw new BackupError("Invalid table data."); }
    if (!Array.isArray(rows) || rows.length !== t.count || rows.some(row => !row || typeof row !== "object" || Array.isArray(row))) throw new BackupError("Table row count or shape is invalid.");
  }
  return p;
}
export function isBackupPath(name: string) {
  const parts = name.split("/");
  if (parts.some(p => !p || p === "." || p === ".." || p.startsWith(".") || /^(?:secrets?|credentials?|private[-_]?key|token[-_]?key)\.(?:json|yaml|yml|txt|bin)$/i.test(p) || /^(node_modules|dist|build|coverage|cache|tmp|temp|__pycache__)$/i.test(p) || /[\\:\u0000-\u001f]/.test(p))) return false;
  if (/\.(?:pem|pfx|p12|key|crt|sqlite3?|db|dump|sql\.gz|cfbackup)$/i.test(name) || /(?:^|\/)\.env/i.test(name)) return false;
  return /^(?:app|components|lib|public|scripts|services|tests|docs|backend\/(?:src|api|scripts|tests))\//.test(name) ||
    // Accept historical archive entries without reintroducing deployment files
    // into new snapshots. Restoring CMS data never executes archived source.
    /^(?:package(?:-lock)?\.json|next\.config\.ts|tsconfig\.json|middleware\.ts|eslint\.config\.mjs|backend\/package(?:-lock)?\.json|backend\/tsconfig\.json|vercel\.json|backend\/vercel\.json)$/.test(name);
}
export async function encodeBackup(payload: Backup, passphrase: string): Promise<Buffer> {
  passphraseSchema.parse(passphrase);
  validatePayload(payload);
  const raw = Buffer.from(JSON.stringify(payload));
  if (raw.length > MAX_PAYLOAD_BYTES) throw new BackupError("Backup exceeds the uncompressed size limit.", 413);
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const key = await derive(passphrase, salt, 32) as Buffer;
  try {
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(MAGIC);
    const zipped = await compress(raw, { level: 6 });
    const encrypted = Buffer.concat([cipher.update(zipped), cipher.final()]);
    const output = Buffer.concat([MAGIC, salt, nonce, cipher.getAuthTag(), encrypted]);
    if (output.length > MAX_ARCHIVE_BYTES) throw new BackupError("Backup exceeds the compressed size limit.", 413);
    return output;
  } finally { key.fill(0); }
}
export async function decodeBackup(bytes: Buffer, passphrase: string): Promise<Backup> {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_ARCHIVE_BYTES || bytes.length <= MAGIC.length + 44 || !bytes.subarray(0, MAGIC.length).equals(MAGIC)) throw new BackupError("Not a supported .cfbackup file.");
  if (!passphraseSchema.safeParse(passphrase).success) throw new BackupError("Enter the backup passphrase.");
  const start = MAGIC.length;
  const key = await derive(passphrase, bytes.subarray(start, start + 16), 32) as Buffer;
  try {
    const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(start + 16, start + 28));
    cipher.setAAD(MAGIC);
    cipher.setAuthTag(bytes.subarray(start + 28, start + 44));
    const zipped = Buffer.concat([cipher.update(bytes.subarray(start + 44)), cipher.final()]);
    const raw = await decompress(zipped, { maxOutputLength: MAX_PAYLOAD_BYTES });
    return validatePayload(JSON.parse(raw.toString("utf8")));
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError("Backup could not be opened. The passphrase may be incorrect or the file is damaged.");
  } finally { key.fill(0); }
}
export function manifestOf(backup: Backup) {
  return { version: 1, snapshotAt: backup.createdAt, tables: backup.tables.length, rows: backup.tables.reduce((sum, item) => sum + item.count, 0), sourceFiles: backup.source.length };
}

export function orderTables(tables: string[], relations: { child: string; parent: string }[]) {
  const pending = new Set(tables);
  const out: string[] = [];
  for (const rel of relations) if (rel.child !== rel.parent && pending.has(rel.child) && !pending.has(rel.parent)) {
    throw new BackupError("An unsupported external database relationship prevents safe restore.", 409);
  }
  while (pending.size) {
    const ready = [...pending].filter(name => !relations.some(r => r.child === name && r.parent !== name && pending.has(r.parent)));
    if (!ready.length) throw new BackupError("Cyclic database relationships require a reviewed restore migration.", 409);
    for (const name of ready) { out.push(name); pending.delete(name); }
  }
  return out;
}
