import { getSiteUrl, siteOriginAllowsIndex } from "./site-origin";
import { isPrivateIndexPath } from "./indexing-policy";
import { internalApiOrigin } from "./server-api-origin";
import { isSelfCanonical } from "@/backend/src/seo-url-policy";

type Row = Record<string, unknown>;
export type SitemapEntry = { url: string; lastModified?: Date; images?: string[] };
export type SitemapGroup = "posts" | "pages" | "categories" | "tags" | "authors" | "images";
export type PublicSitemap = {
  allowed: boolean;
  homepage: SitemapEntry[];
  blog: SitemapEntry[];
  groups: Record<SitemapGroup, SitemapEntry[]>;
};
export const sitemapGroups: SitemapGroup[] = ["posts", "pages", "categories", "tags", "authors", "images"];
const empty = (): PublicSitemap => ({
  allowed: false, homepage: [], blog: [],
  groups: { posts: [], pages: [], categories: [], tags: [], authors: [], images: [] }
});
function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.filter((r): r is Row => !!r && typeof r === "object" && !Array.isArray(r)) : [];
}
function segment(value: unknown): string | undefined {
  if (typeof value !== "string" || !value || value.length > 300 || /[\/\\?#%\s\x00-\x1f\x7f]/.test(value) || value === "." || value === "..") return;
  try { return encodeURIComponent(value); } catch { return; }
}
function absolutePublicPath(path: string, site: string): string | undefined {
  if (isPrivateIndexPath(path)) return;
  try {
    const url = new URL(path, site);
    if (url.origin !== site || url.search || url.hash || isPrivateIndexPath(url.pathname)) return;
    return url.href;
  } catch { return; }
}
function date(value: unknown): Date | undefined {
  if (typeof value !== "string" || !value) return;
  const result = new Date(value);
  return Number.isFinite(result.valueOf()) ? result : undefined;
}
function publicImage(value: unknown, site: string): string | undefined {
  if (typeof value !== "string" || !value.trim()) return;
  try {
    const result = new URL(value, site);
    if (!["https:", "http:"].includes(result.protocol) || result.username || result.password || isPrivateIndexPath(result.pathname)) return;
    result.hash = "";
    return result.href;
  } catch { return; }
}
function noindex(value: unknown) {
  return typeof value === "string" && value.toLowerCase().split(/[\s,]+/).some(token => token === "noindex" || token === "none");
}
function safeEntry(row: Row, path: string, site: string, image?: unknown): SitemapEntry | undefined {
  if (row.status !== undefined && row.status !== "published" || noindex(row.robots_meta)) return;
  const url = absolutePublicPath(path, site);
  if (!url) return;
  const options = row.seo_options && typeof row.seo_options === "object" ? row.seo_options as Row : undefined;
  if (options?.redirect) return;
  const canonical = row.canonical_url ?? options?.canonicalUrl;
  if (typeof canonical === "string" && !isSelfCanonical(canonical, new URL(url), site)) return;
  const modified = date(row.updated_at) ?? date(row.published_at);
  const imageUrl = publicImage(image, site);
  return { url, ...(modified ? { lastModified: modified } : {}), ...(imageUrl ? { images: [imageUrl] } : {}) };
}
function unique(entries: Array<SitemapEntry | undefined>): SitemapEntry[] {
  return [...new Map(entries.filter((entry): entry is SitemapEntry => !!entry).map(entry => [entry.url, entry])).values()];
}
/** The backend has already evaluated publication, per-content SEO, redirects,
 * crawl rules and canonical eligibility. Fail closed when the policy feed is
 * unavailable or malformed, and recheck private route boundaries here. */
export function publicSitemapFromData(data: unknown, site = getSiteUrl()): PublicSitemap {
  if (!siteOriginAllowsIndex() || !data || typeof data !== "object" || Array.isArray(data)) return empty();
  const raw = data as Row;
  if (raw.allowIndex !== true) return empty();
  const posts = unique(rows(raw.posts).map(r => { const s = segment(r.slug); return s ? safeEntry(r, "/blog/" + s, site, r.featured_image) : undefined; }));
  const pages = unique(rows(raw.pages).map(r => { const s = segment(r.slug); return s && s !== "blog" ? safeEntry(r, "/" + s, site, r.featured_image) : undefined; }));
  const categories = unique(rows(raw.categories).map(r => { const s = segment(r.slug); return s ? safeEntry(r, "/category/" + s, site, r.image_url) : undefined; }));
  const tags = unique(rows(raw.tags).map(r => { const s = segment(r.slug); return s ? safeEntry(r, "/tag/" + s, site) : undefined; }));
  const authors = unique(rows(raw.authors).map(r => {
    const id = typeof r.id === "number" ? r.id : typeof r.id === "string" && /^\d+$/.test(r.id) ? Number(r.id) : NaN;
    return Number.isSafeInteger(id) && id > 0 ? safeEntry(r, "/author/" + id, site) : undefined;
  }));
  return {
    allowed: true,
    homepage: raw.homepage === true ? [{ url: site + "/" }] : [],
    blog: raw.blog === true ? [{ url: site + "/blog" }] : [],
    groups: { posts, pages, categories, tags, authors, images: posts.filter(p => !!p.images?.length) }
  };
}
export async function loadPublicSitemap(): Promise<PublicSitemap> {
  if (!siteOriginAllowsIndex()) return empty();
  try {
    const res = await fetch(internalApiOrigin + "/api/public/sitemap-data", { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000) });
    if (res.ok) return publicSitemapFromData(await res.json());
  } catch { /* Never advertise guessed public entries when the policy feed is unavailable. */ }
  return empty();
}
export function xmlEscape(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}