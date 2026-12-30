import { internalApiOrigin } from "@/lib/server-api-origin";
import type { MetadataRoute } from "next";
import { getPublicSettings } from "@/lib/api";
import { getSiteUrl, siteOriginAllowsIndex } from "@/lib/site-origin";
import { privateDocumentPrefixes, privateResourcePrefixes } from "@/lib/indexing-policy";
import { parseRobotsRules } from "@/backend/src/seo-robots-policy";
import { sitemapGroups } from "@/lib/public-sitemap";

function ownSitemap(value: string, site: string) {
  try {
    const url = new URL(value);
    if (url.origin !== site || url.username || url.password || url.search || url.hash) return false;
    return ["/sitemap.xml", "/sitemap-index.xml", ...sitemapGroups.map(kind => "/sitemaps/" + kind + ".xml")].includes(url.pathname);
  } catch { return false; }
}
function isRuleUnder(rule: string, prefixes: readonly string[]) {
  let normalized = rule.replace(/\$$/, "").toLowerCase();
  try { normalized = decodeURIComponent(normalized); } catch { /* Preserve malformed custom public rules. */ }
  return prefixes.some(path => normalized === path || normalized.startsWith(path + "/") || normalized.startsWith(path + "*"));
}
const crawlNoindexDocuments = [...privateDocumentPrefixes, "/admin/login", "/admin/register", "/admin/forgot-pws"];
function readRobotsRules(content: string, siteUrl: string): MetadataRoute.Robots | undefined {
  const { groups, sitemaps } = parseRobotsRules(content);
  if (!groups.length) return undefined;
  const ownMaps = sitemaps.filter(value => ownSitemap(value, siteUrl));
  return {
    rules: groups.map(({ userAgent, allow, disallow, crawlDelay }) => ({
      userAgent,
      // Crawlers must be able to fetch unauthenticated login/preview responses
      // to discover their noindex directive. Authentication—not robots—is the
      // access control boundary. Preserve broader custom public crawl rules.
      allow: [...new Set([...allow.filter(rule => !isRuleUnder(rule, privateResourcePrefixes)), ...crawlNoindexDocuments])],
      disallow: [...new Set([...disallow.filter(rule => !isRuleUnder(rule, privateDocumentPrefixes)), ...privateResourcePrefixes])],
      ...(crawlDelay !== undefined ? { crawlDelay } : {})
    })),
    sitemap: ownMaps.length ? ownMaps : [siteUrl + "/sitemap.xml"]
  };
}
function defaultRobots(siteUrl: string, allowIndex: boolean): MetadataRoute.Robots {
  return {
    // Public content and private document responses remain crawlable so their
    // noindex directives can be read. Private API/attachment access is guarded
    // separately and never included in a public sitemap.
    rules: { userAgent: "*", allow: "/", disallow: [...privateResourcePrefixes] },
    ...(allowIndex ? { sitemap: siteUrl + "/sitemap.xml" } : {})
  };
}
export default async function robots(): Promise<MetadataRoute.Robots> {
  const siteUrl = getSiteUrl();
  if (!siteOriginAllowsIndex()) return defaultRobots(siteUrl, false);
  try {
    const res = await fetch(internalApiOrigin + "/api/public/robots", { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const data = (await res.json()) as { content?: string; allowIndex?: boolean };
      if (data.allowIndex !== true) return defaultRobots(siteUrl, false);
      return (typeof data.content === "string" && readRobotsRules(data.content, siteUrl)) || defaultRobots(siteUrl, true);
    }
  } catch { /* Fall back to verified public settings, which fail closed when unavailable. */ }
  const settings = await getPublicSettings();
  return defaultRobots(siteUrl, settings.seo_robots_index !== false);
}