import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const cloudinaryCredentials = z.strictObject({
  cloudName: z.string().trim().regex(/^[A-Za-z0-9_-]{1,128}$/),
  // Cloudinary credentials are opaque. Basic auth encodes them server-side;
  // only control characters, spaces and a colon in the key are unsafe.
  apiKey: z.string().trim().regex(/^[\x21-\x39\x3b-\x7e]{1,128}$/),
  apiSecret: z.string().trim().regex(/^[\x21-\x7e]{1,256}$/)
});
export type CloudinaryCredentials = z.infer<typeof cloudinaryCredentials>;
export class CloudinaryError extends Error {
  constructor(readonly status: 400 | 409 | 503, message: string) { super(message); }
}
export const hashBytes = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export const cloudinaryImageMime = (mime: string) =>
  ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "image/x-icon"].includes(mime);
const apiBase = (c: CloudinaryCredentials) => "https://api.cloudinary.com/v1_1/" + encodeURIComponent(c.cloudName);
const auth = (c: CloudinaryCredentials) => "Basic " + Buffer.from(c.apiKey + ":" + c.apiSecret).toString("base64");
const safeFailure = () => new CloudinaryError(503, "Cloudinary did not complete the operation. Original files and references remain unchanged.");
async function request(fetcher: typeof fetch, url: string, init: RequestInit, timeout: number) {
  try { return await fetcher(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeout) }); }
  catch { throw safeFailure(); }
}
export async function probeCloudinary(c: CloudinaryCredentials, fetcher: typeof fetch = fetch) {
  const response = await request(fetcher, apiBase(c) + "/ping", { headers: { Authorization: auth(c) } }, 8000);
  if (response.status === 401 || response.status === 403) throw new CloudinaryError(400, "Cloudinary credentials were rejected.");
  if (!response.ok) throw safeFailure();
  const result: unknown = await response.json().catch(() => null);
  if (!result || typeof result !== "object" || !("status" in result) || result.status !== "ok") throw safeFailure();
}
const uploaded = z.object({
  public_id: z.string().min(1).max(255), asset_id: z.string().min(1).max(255),
  version: z.number().int().positive().safe(), secure_url: z.string().max(1024), signature: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i),
  resource_type: z.literal("image"), type: z.literal("upload"),
  format: z.string().regex(/^[a-z0-9]{1,12}$/i), bytes: z.number().int().positive(),
  width: z.number().int().positive().optional(), height: z.number().int().positive().optional()
});
export function safeCloudinaryDelivery(url: string, cloud: string, publicId: string, version: string | number) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.host === "res.cloudinary.com" &&
      !parsed.username && !parsed.password && !parsed.search && !parsed.hash &&
      (() => { const prefix = "/" + cloud + "/image/upload/v" + version + "/" + publicId + "."; return parsed.pathname.startsWith(prefix) && /^[a-z0-9]{1,12}$/i.test(parsed.pathname.slice(prefix.length)); })();
  } catch { return false; }
}
export type CloudinaryAsset = z.infer<typeof uploaded> & { cloudName: string; sha256: string };
export async function uploadVerifiedImage(c: CloudinaryCredentials, bytes: Buffer, mime: string, filename: string,
  identity: string, fetcher: typeof fetch = fetch): Promise<CloudinaryAsset> {
  if (!cloudinaryImageMime(mime) || bytes.length < 1 || bytes.length > 10 * 1024 * 1024 ||
      !/^[a-z0-9-]{1,100}$/i.test(identity)) throw new CloudinaryError(400, "Unsupported image for Cloudinary.");
  const sha256 = hashBytes(bytes);
  // Deterministic IDs make retry safe; never overwrite or delete an existing asset.
  const publicId = "contentflow/" + identity + "-" + sha256.slice(0, 24);
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(bytes)], { type: mime }), filename);
  form.set("public_id", publicId);
  form.set("overwrite", "false");
  const response = await request(fetcher, apiBase(c) + "/image/upload", { method: "POST", headers: { Authorization: auth(c) }, body: form }, 16000);
  if (!response.ok) throw safeFailure();
  const parsed = uploaded.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw safeFailure();
  const a = parsed.data;
  const digest = createHash(a.signature.length === 64 ? "sha256" : "sha1").update("public_id=" + a.public_id + "&version=" + a.version + c.apiSecret).digest("hex");
  if (a.public_id !== publicId || a.bytes !== bytes.length || !timingSafeEqual(Buffer.from(digest, "hex"), Buffer.from(a.signature, "hex")) ||
      !safeCloudinaryDelivery(a.secure_url, c.cloudName, publicId, a.version)) throw safeFailure();
  // Verify the public original is actually deliverable; never send credentials to the CDN.
  const head = await request(fetcher, a.secure_url, { method: "HEAD" }, 6000);
  if (!head.ok || !/^image\//i.test(head.headers.get("content-type") ?? "")) throw safeFailure();
  return { ...a, cloudName: c.cloudName, sha256 };
}

