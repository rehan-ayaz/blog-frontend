import type { FastifyInstance, FastifyRequest } from "fastify";

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);
const sessionCookie = /(?:^|;\s*)cf_(?:access|refresh)_token=/;
const serverRoutes = new Set(["/api/email/webhooks/resend", "/api/internal/site-email/drain"]);

function originOf(value: string | undefined): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.origin : undefined;
  } catch { return undefined; }
}

export function requestAllowed(req: Pick<FastifyRequest, "method" | "url" | "headers">, trustedOrigins: ReadonlySet<string>): boolean {
  const origin = req.headers.origin;
  // Reject a supplied untrusted Origin even on reads; CORS remains a second layer.
  if (origin !== undefined && (!originOf(origin) || origin !== originOf(origin) || !trustedOrigins.has(origin))) return false;
  if (safeMethods.has(req.method)) return true;
  const path = req.url.split("?")[0]!;
  // API-key and signed webhook/worker endpoints authenticate independently.
  if (path.startsWith("/api/v1/") || serverRoutes.has(path)) return true;
  const referer = req.headers.referer;
  const fetchSite = req.headers["sec-fetch-site"];
  if (fetchSite === "cross-site") return false;
  if (origin === undefined && referer !== undefined) {
    const source = originOf(referer);
    if (!source || !trustedOrigins.has(source)) return false;
  }
  if (sessionCookie.test(req.headers.cookie ?? "")) {
    // A hostile browser origin cannot attach this non-simple header without allowed CORS.
    return Boolean(origin || referer || fetchSite === "same-origin" || req.headers["x-contentflow-csrf"] === "1");
  }
  return true;
}

export function registerRequestSecurity(app: FastifyInstance, allowedOrigins: string[]) {
  const trusted = new Set(allowedOrigins.flatMap(value => {
    const origin = originOf(value);
    return origin && origin === value.replace(/\/$/, "") ? [origin] : [];
  }));
  app.addHook("onRequest", async (req, reply) => {
    if (req.url.length > 8192) return reply.code(414).send({error:"Request URL is too long."});
    if (!requestAllowed(req, trusted)) return reply.code(403).send({ error: "Request origin could not be verified." });
  });
  app.setErrorHandler((error, req, reply) => {
    const status = error && typeof error === "object" && "statusCode" in error ? error.statusCode : undefined;
    const code = typeof status === "number" && status >= 400 && status <= 599 ? status : 500;
    if (code >= 500) {
      req.log.error({ statusCode: code, method: req.method }, "Request failed.");
      return reply.code(code).send({ error: code === 503 ? "Service temporarily unavailable." : "An unexpected error occurred." });
    }
    const message = code === 429 ? "Too many requests. Try again shortly."
      : code === 413 ? "Request is too large." : code === 415 ? "Unsupported content type."
      : code === 401 ? "Authentication required." : code === 403 ? "Request denied."
      : code === 404 ? "Not found." : "Invalid request.";
    return reply.code(code).send({ error: message });
  });
}
