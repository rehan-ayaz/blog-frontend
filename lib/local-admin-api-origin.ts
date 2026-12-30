import { forwardedApiOrigin } from "./server-api-origin";
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function localAdminApiOrigin(configured = forwardedApiOrigin): string {
  const url = new URL(configured);
  if (url.protocol !== "http:" || !loopback.has(url.hostname) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("The development API must use a credential-free HTTP loopback origin.");
  }
  return url.origin;
}

// A single bounded window per loopback route protects the proxy before it
// reads the body. Arbitrary cookie values cannot create new buckets.
const windows = new Map<"search" | "import", { until: number; count: number }>();

export function localProxyLimit(route: "search" | "import", now = Date.now()): Response | undefined {
  const current = windows.get(route);
  if (!current || now >= current.until) {
    windows.set(route, { until: now + 60_000, count: 1 });
    return;
  }
  if (current.count < (route === "search" ? 120 : 10)) {
    current.count++;
    return;
  }
  return Response.json({ error: "Too many requests. Please try again shortly." }, {
    status: 429,
    headers: { "Cache-Control": "private, no-store", "Retry-After": String(Math.ceil((current.until - now) / 1000)) }
  });
}
