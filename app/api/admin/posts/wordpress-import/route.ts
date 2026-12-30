import type { NextRequest } from "next/server";
import { localAdminApiOrigin, localProxyLimit } from "@/lib/local-admin-api-origin";

const noStore = { "Cache-Control": "private, no-store" };
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

export async function POST(request: NextRequest) {
  if (process.env.NODE_ENV !== "development" || !loopback.has(request.nextUrl.hostname)) {
    return Response.json({ error: "Not found" }, { status: 404, headers: noStore });
  }
  const origin = request.headers.get("origin");
  if ((origin && origin !== request.nextUrl.origin) || (!origin && request.headers.get("x-contentflow-csrf") !== "1")) {
    return Response.json({ error: "Open the import page in your local admin panel." }, { status: 403, headers: noStore });
  }
  const token = request.cookies.get("cf_access_token")?.value;
  if (!token) return Response.json({ error: "Authentication required" }, { status: 401, headers: noStore });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return Response.json({ error: "The import request must use JSON." }, { status: 415, headers: noStore });
  }
  const maxBytes = 8 * 1024 * 1024; // Same bound as the backend import route.
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > maxBytes)) {
    return Response.json({ error: "Import request exceeds 8 MB." }, { status: 413, headers: noStore });
  }
  const limited = localProxyLimit("import");
  if (limited) return limited;
  let bytes = 0;
  const body = request.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > maxBytes) throw new Error("Import body limit exceeded");
      controller.enqueue(chunk);
    }
  }));

  // Forward the import to the configured loopback API.
  try {
    const upstream = new URL("/api/admin/posts/wordpress-import", localAdminApiOrigin());
    const init: RequestInit & { duplex: "half" } = {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body,
      duplex: "half",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(90_000)
    };
    const response = await fetch(upstream, init);
    if (response.status === 404) {
      return Response.json({ error: "The local API needs a restart to load WordPress Import." }, { status: 503, headers: noStore });
    }
    return new Response(response.body, {
      status: response.status,
      headers: { ...noStore, "Content-Type": "application/json" }
    });
  } catch {
    if (bytes > maxBytes) return Response.json({ error: "Import request exceeds 8 MB." }, { status: 413, headers: noStore });
    return Response.json({ error: "The local import API did not respond. Check Posts before retrying." }, { status: 503, headers: noStore });
  }
}
