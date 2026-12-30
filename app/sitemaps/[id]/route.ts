import { NextResponse } from "next/server";
import { loadPublicSitemap, sitemapGroups, xmlEscape, type SitemapGroup } from "@/lib/public-sitemap";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const kind = id.replace(/\.xml$/i, "") as SitemapGroup;
  if (!sitemapGroups.includes(kind)) return new NextResponse("Not Found", { status: 404, headers: { "X-Robots-Tag": "noindex, nofollow" } });
  const data = await loadPublicSitemap();
  const image = kind === "images";
  const body = data.groups[kind].map(entry => "<url><loc>" + xmlEscape(entry.url) + "</loc>" +
    (entry.lastModified ? "<lastmod>" + entry.lastModified.toISOString() + "</lastmod>" : "") +
    (image ? (entry.images ?? []).map(url => "<image:image><image:loc>" + xmlEscape(url) + "</image:loc></image:image>").join("") : "") +
    "</url>").join("");
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"' +
    (image ? ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"' : "") + ">" + body + "</urlset>";
  return new NextResponse(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" } });
}