import { NextResponse } from "next/server";
import { getSiteUrl } from "@/lib/site-origin";
import { loadPublicSitemap, sitemapGroups, xmlEscape } from "@/lib/public-sitemap";

export async function GET() {
  const site = getSiteUrl();
  const data = await loadPublicSitemap();
  const body = sitemapGroups.filter(kind => data.groups[kind].length > 0)
    .map(kind => "<sitemap><loc>" + xmlEscape(site + "/sitemaps/" + kind + ".xml") + "</loc></sitemap>").join("");
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + body + "</sitemapindex>";
  return new NextResponse(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store" } });
}