import type { NextRequest } from "next/server";
import { localAdminApiOrigin, localProxyLimit } from "@/lib/local-admin-api-origin";

const noStore = { "Cache-Control": "private, no-store" };
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

export async function GET(request: NextRequest) {
  // Forward development requests to the configured loopback API.
  if (process.env.NODE_ENV !== "development" || !loopback.has(request.nextUrl.hostname)) {
    return Response.json({ error: "Not found" }, { status: 404, headers: noStore });
  }

  const token = request.cookies.get("cf_access_token")?.value;
  if (!token) return Response.json({ error: "Authentication required" }, { status: 401, headers: noStore });

  const query = request.nextUrl.searchParams.get("q") ?? "";
  if (query.trim().length < 2 || query.length > 120) {
    return Response.json({ error: "Search must be 2-120 characters." }, { status: 400, headers: noStore });
  }

  const limited = localProxyLimit("search");
  if (limited) return limited;
  try {
    const upstream = new URL("/api/admin/search", localAdminApiOrigin());
    upstream.searchParams.set("q", query);
    const response = await fetch(upstream, {
      headers: { Authorization: "Bearer " + token },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(4000)
    });
    return new Response(response.body, {
      status: response.status,
      headers: { ...noStore, "Content-Type": "application/json" }
    });
  } catch {
    return Response.json({ error: "Local search service unavailable" }, { status: 503, headers: noStore });
  }
}
