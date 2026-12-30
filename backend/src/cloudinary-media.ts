import type { PoolClient } from "pg";
import { z } from "zod";
import { pool, query } from "./db/pool.js";
import { encryptSecret, decryptSecret } from "./utils/crypto.js";
import { CloudinaryError, cloudinaryCredentials, cloudinaryImageMime, probeCloudinary, uploadVerifiedImage, safeCloudinaryDelivery, type CloudinaryAsset, type CloudinaryCredentials } from "./utils/cloudinary-client.js";
type ConfigRow = { cloud_name: string; credentials_encrypted: string; enabled: boolean; tested_at: Date; updated_at: Date };
type Client = Pick<PoolClient, "query">;
const configSql = "SELECT cloud_name, credentials_encrypted, enabled, tested_at, updated_at FROM cf_cloudinary_settings WHERE id=1";
async function readConfig(client: Client = pool): Promise<ConfigRow | undefined> {
  try {
    const present = (await client.query<{ name: string | null }>("SELECT to_regclass('public.cf_cloudinary_settings')::text AS name")).rows[0]?.name;
    return present ? (await client.query<ConfigRow>(configSql)).rows[0] : undefined;
  }
  catch (error) {
    // An older schema can still accept existing local uploads before the additive migration is applied.
    if ((error as { code?: string }).code === "42P01") return undefined;
    throw error;
  }
}
function unwrap(row: ConfigRow): CloudinaryCredentials {
  try { return cloudinaryCredentials.parse({ cloudName: row.cloud_name, ...JSON.parse(decryptSecret(row.credentials_encrypted)) }); }
  catch { throw new CloudinaryError(503, "Stored Cloudinary credentials cannot be decrypted. Re-enter them in Settings."); }
}
export async function cloudinaryStatus() {
  const row = await readConfig();
  return { configured: !!row, cloudName: row?.cloud_name ?? "", enabled: row?.enabled ?? false,
    testedAt: row?.tested_at ?? null, updatedAt: row?.updated_at ?? null };
}
export const cloudinarySettingsInput = z.strictObject({
  cloudName: z.string().trim().regex(/^[A-Za-z0-9_-]{1,128}$/),
  apiKey: z.string().max(128).optional(), apiSecret: z.string().max(256).optional(), enabled: z.boolean().default(false)
});
export async function resolveCloudinaryInput(input: z.infer<typeof cloudinarySettingsInput>) {
  const row = await readConfig();
  const reused = row && row.cloud_name === input.cloudName && (!input.apiKey?.trim() || !input.apiSecret?.trim()) ? unwrap(row) : undefined;
  const parsed = cloudinaryCredentials.safeParse({ cloudName: input.cloudName, apiKey: input.apiKey?.trim() || reused?.apiKey, apiSecret: input.apiSecret?.trim() || reused?.apiSecret });
  if (!parsed.success) throw new CloudinaryError(400, "Enter a valid Cloud Name, API Key and API Secret.");
  return parsed.data;
}
export async function saveCloudinary(input: z.infer<typeof cloudinarySettingsInput>, fetcher: typeof fetch = fetch) {
  const row = await readConfig();
  // Permit disabling without a live provider; no credentials or media are deleted.
  if (!input.enabled && row?.cloud_name === input.cloudName && !input.apiKey?.trim() && !input.apiSecret?.trim()) {
    await query("UPDATE cf_cloudinary_settings SET enabled=false, updated_at=NOW() WHERE id=1");
    return cloudinaryStatus();
  }
  const c = await resolveCloudinaryInput(input);
  await probeCloudinary(c, fetcher);
  const encrypted = encryptSecret(JSON.stringify({ apiKey: c.apiKey, apiSecret: c.apiSecret }));
  await query(`INSERT INTO cf_cloudinary_settings(id,cloud_name,credentials_encrypted,enabled,tested_at)
    VALUES(1,$1,$2,$3,NOW()) ON CONFLICT(id) DO UPDATE SET cloud_name=EXCLUDED.cloud_name,
    credentials_encrypted=EXCLUDED.credentials_encrypted,enabled=EXCLUDED.enabled,tested_at=NOW(),updated_at=NOW()`, [c.cloudName,encrypted,input.enabled]);
  return cloudinaryStatus();
}
export async function activeCloudinary(client: Client = pool) {
  const row = await readConfig(client);
  return row?.enabled ? unwrap(row) : undefined;
}
export async function transferNewImage(client: Client, mime: string, bytes: Buffer, filename: string, identity: string) {
  if (!cloudinaryImageMime(mime)) return undefined;
  const c = await activeCloudinary(client);
  return c ? uploadVerifiedImage(c, bytes, mime, filename, identity) : undefined;
}
export async function recordCloudinaryAsset(client: Client, id: number, asset: CloudinaryAsset) {
  return (await client.query(`UPDATE media SET cloudinary_url=$2,cloudinary_public_id=$3,cloudinary_cloud_name=$4,
    cloudinary_asset_id=$5,cloudinary_version=$6,cloudinary_sha256=$7,cloudinary_verified_at=NOW() WHERE id=$1 RETURNING *`,
    [id,asset.secure_url,asset.public_id,asset.cloudName,asset.asset_id,asset.version,asset.sha256])).rows[0];
}
export async function clearCloudinaryAsset(client: Client, id: number) {
  // Neither replacing nor disabling ever destroys a remote asset.
  return (await client.query(`UPDATE media SET cloudinary_url=NULL,cloudinary_public_id=NULL,cloudinary_cloud_name=NULL,
    cloudinary_asset_id=NULL,cloudinary_version=NULL,cloudinary_sha256=NULL,cloudinary_verified_at=NULL WHERE id=$1 RETURNING *`, [id])).rows[0];
}
export async function cloudinaryDelivery(id: string) {
  try {
    const row = (await query<{ url: string; cloud: string; public_id: string; version: string }>(
      `SELECT m.cloudinary_url AS url,m.cloudinary_cloud_name AS cloud,m.cloudinary_public_id AS public_id,m.cloudinary_version AS version
      FROM media m JOIN media_file_contents f ON f.media_id=m.id
      JOIN cf_cloudinary_settings s ON s.id=1 AND s.enabled
      WHERE f.id=$1 AND f.scan_verified_at IS NOT NULL AND m.cloudinary_verified_at IS NOT NULL`, [id])).rows[0];
    return row && safeCloudinaryDelivery(row.url,row.cloud,row.public_id,row.version) ? row.url : undefined;
  } catch { return undefined; } // Existing local delivery is always the fallback.
}

