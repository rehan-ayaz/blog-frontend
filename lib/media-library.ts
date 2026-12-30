export interface MediaAsset {
  id: number;
  name: string;
  type: string;
  folder: string;
  url: string;
  size?: string;
  alt_text?: string;
  title?: string;
  description?: string;
  caption?: string;
  created_at?: string;
  width?: number | null;
  height?: number | null;
  mime_type?: string | null;
  stored_in_database?: boolean;
  cloudinary_url?: string | null;
  cloudinary_public_id?: string | null;
  cloudinary_verified_at?: string | null;
}

export const mediaAccept = "image/png,image/jpeg,image/webp,image/avif,image/gif,image/x-icon,image/vnd.microsoft.icon,.ico,video/mp4,video/webm,audio/mpeg,audio/mp4,audio/wav,audio/ogg,audio/flac,audio/webm,audio/aac,.mp3,.m4a,.aac,.wav,.ogg,.oga,.flac,.pdf,.docx,.txt";

export function mediaHref(value: string): string {
  if (!value || /[\\\s\x00-\x1f]/.test(value)) return "";
  if (/^\/(?!\/)/.test(value)) return value;
  if (!/^https?:\/\//i.test(value)) return "";
  try {
    const url = new URL(value);
    return url.username || url.password ? "" : url.href;
  } catch { return ""; }
}

export function mediaDownload(asset: MediaAsset): string {
  const href = mediaHref(asset.url);
  if (!href || !asset.stored_in_database) return href;
  return href.split("#")[0] + (href.includes("?") ? "&" : "?") + "download=1";
}

export function isMediaPdf(asset: MediaAsset): boolean {
  return asset.mime_type === "application/pdf" || /\.pdf(?:[?#]|$)/i.test(asset.url) || /\.pdf$/i.test(asset.name);
}

export function mediaDate(value?: string): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC"
  }).format(date) : "—";
}

export async function copyMediaUrl(asset: MediaAsset) {
  const href = mediaHref(asset.url);
  if (!href) throw new Error("This file does not have a valid URL.");
  if (!navigator.clipboard) throw new Error("Clipboard unavailable. Open the attachment and copy its URL.");
  await navigator.clipboard.writeText(new URL(href, window.location.origin).href);
}
