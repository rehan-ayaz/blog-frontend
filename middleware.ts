import { forwardedApiOrigin } from "@/lib/server-api-origin";
import { NextResponse, type NextRequest } from "next/server";
import { documentSecurityPolicy, isAdminDocument } from "./lib/content-security-policy";

import { isPrivateIndexPath, privateRobotsHeader } from "./lib/indexing-policy";

const redirectApi = forwardedApiOrigin;

async function findPublicRedirect(request: NextRequest): Promise<NextResponse | undefined> {
  if (request.method !== "GET" && request.method !== "HEAD") return;
  try {
    const lookup = new URL("/api/public/redirect", redirectApi);
    lookup.searchParams.set("path", request.nextUrl.pathname);
    const res = await fetch(lookup, { cache: "no-store", signal: AbortSignal.timeout(1000) });
    if (!res.ok) return;
    const { redirect } = await res.json() as { redirect?: { new_path: string; status_code: number } | null };
    if (!redirect) return;
    if (redirect.status_code === 410 || redirect.status_code === 451) {
      return new NextResponse(redirect.status_code === 410 ? "Gone" : "Unavailable for Legal Reasons", {
        status: redirect.status_code, headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    if (redirect.status_code !== 301 && redirect.status_code !== 302 && redirect.status_code !== 307) return;
    const dest = new URL(redirect.new_path, request.url);
    if (!/^(http|https):$/.test(dest.protocol) || dest.username || dest.password || dest.origin === request.nextUrl.origin && dest.pathname === request.nextUrl.pathname) return;
    const response = NextResponse.redirect(dest, redirect.status_code);
    if (dest.origin === request.nextUrl.origin && isPrivateIndexPath(dest.pathname)) response.headers.set("X-Robots-Tag", privateRobotsHeader);
    return response;
  } catch {
    // Public pages must keep loading if the optional redirect lookup is unavailable.
    return;
  }
}

export async function middleware(request: NextRequest) {
  // Legacy attachments are private records, never static public assets.
  if (request.nextUrl.pathname.startsWith("/uploads/forms/")) {
    return new NextResponse("Not Found", {status:404,headers:{"Cache-Control":"private, no-store","X-Robots-Tag":privateRobotsHeader}});
  }
  if (request.nextUrl.pathname.startsWith("/admin/ai-")) {
    return new NextResponse("Not Found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": privateRobotsHeader, "Cache-Control": "private, no-store" } });
  }
  const filename = request.nextUrl.pathname.slice(1);
  if (/^google[0-9a-f]{16}\.html$/.test(filename)) {
    const target = request.nextUrl.clone();
    target.pathname = "/api/google-verification/" + filename;
    return NextResponse.rewrite(target);
  }
  const admin = isAdminDocument(request.nextUrl.pathname);
  const privateIndex = isPrivateIndexPath(request.nextUrl.pathname);
  // Admin routes must never be resolved by editable public redirect rules.
  if (!privateIndex) {
    const moved = await findPublicRedirect(request);
    if (moved) return moved;
  }
  const nonce = btoa(crypto.randomUUID());
  const dev = process.env.NODE_ENV === "development";
  const policy = documentSecurityPolicy({ nonce, development: dev, admin, configuredOrigin: process.env.NEXT_PUBLIC_API_URL });
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("x-contentflow-private-index", privateIndex ? "1" : "0");
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  if (privateIndex) {
    response.headers.set("X-Robots-Tag", privateRobotsHeader);
    response.headers.set("Cache-Control", "private, no-store, max-age=0");
  }
  return response;
}

export const config = {
  matcher: ["/uploads/forms/:path*", "/admin/:path*", "/((?!api(?:/|$)|admin(?:/|$)|_next(?:/|$)|.*\\.[a-zA-Z0-9]+$).*)", "/:file(google[0-9a-f]{16}\\.html)"]
};
