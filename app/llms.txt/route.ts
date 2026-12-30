import { internalApiOrigin } from "@/lib/server-api-origin";
import { NextResponse } from "next/server";
import { indexPageSize, loadCategories, loadPublishedPage, readPage, renderIndex } from "@/lib/llms-export";
import { getSiteUrl } from "@/lib/seo";

export const revalidate = 120;
const apiBase = internalApiOrigin;
const headers = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=120, stale-while-revalidate=300" };
const errorHeaders = { ...headers, "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const page = readPage(new URL(request.url).searchParams);
  if (page === null) return new NextResponse("Invalid archive page.\n", { status: 400, headers: errorHeaders });
  try {
    const [posts, categories] = await Promise.all([loadPublishedPage(apiBase, page, indexPageSize), page === 1 ? loadCategories(apiBase) : Promise.resolve([])]);
    if (page > 1 && !posts.items.length) return new NextResponse("Archive page not found.\n", { status: 404, headers: errorHeaders });
    return new NextResponse(renderIndex(getSiteUrl(), page, posts, categories), { headers });
  } catch {
    return new NextResponse("The published archive is temporarily unavailable.\n", { status: 503, headers: errorHeaders });
  }
}
