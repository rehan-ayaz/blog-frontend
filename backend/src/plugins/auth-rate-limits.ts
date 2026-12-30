import { createHmac, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { makeRateLimitStore, type RateLimitSource } from "../cache/rate-limit-store.js";

function canonicalAddress(address: unknown): string | undefined {
  if (typeof address !== "string") return;
  const value = address.trim();
  if (isIP(value) === 4) return value;
  if (isIP(value) === 6 && !value.includes("%")) {
    // Collapse equivalent IPv6 representations (including IPv4-mapped addresses).
    const canonical = new URL("http://[" + value + "]").hostname.slice(1, -1);
    const mapped = /^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/i.exec(canonical);
    if (mapped) return [parseInt(mapped[1]!,16) >>> 8,parseInt(mapped[1]!,16)&255,parseInt(mapped[2]!,16) >>> 8,parseInt(mapped[2]!,16)&255].join(".");
    return canonical;
  }
}

/** Ignore caller-supplied forwarding headers; use the socket address. */
export function rateLimitClientKey(req: Pick<FastifyRequest, "headers" | "ip">): string {
  return canonicalAddress(req.ip) || "unknown";
}

const accountIdentifier = z.string().email().max(254);
const loginIdentifier = z.string().trim().min(3).max(254).refine(value => accountIdentifier.safeParse(value).success || /^[a-z0-9][a-z0-9._-]{2,63}$/i.test(value));
const policies = {
  "/api/auth/login": { name: "login", max: 12, window: 5 * 60_000 },
  "/api/auth/register": { name: "register", max: 5, window: 15 * 60_000 }
} as const;

export interface RateLimitBlockedEvent { action: "login" | "register" }

/** Best-effort evidence of a shared per-account threshold crossing; no submitted
 * identifier, password, token or raw user-agent is recorded. */
export async function recordSecurityRateLimitBlocked(req: FastifyRequest, _event: RateLimitBlockedEvent): Promise<void> {
  const [{ query }, { collectSecurityDevice }] = await Promise.all([
    import("../db/pool.js"), import("../utils/security-device.js")
  ]);
  const device = collectSecurityDevice(req);
  await query("INSERT INTO audit_logs (action, entity_type, ip_address, security_context) VALUES ('auth.suspicious_activity', 'user', $1, $2::jsonb)",
    [device.ipAddress, JSON.stringify({ ...device.context, status: "failed", riskReason: "account_rate_limit_exceeded" })]);
}

export function registerAuthenticationRateLimits(
  app: FastifyInstance,
  source: RateLimitSource,
  options: { requireShared: boolean; signingSecret: string; namespace?: string; resolveUsernameEmail?: (username: string) => Promise<string | undefined>; recordBlocked?: (req: FastifyRequest, event: RateLimitBlockedEvent) => Promise<void> }
) {
  const Store = makeRateLimitStore(source, options.namespace || "cf:security-auth:v1:", options.requireShared);
  const counter = new Store({ cache: 5000 });
  // A separate strict IP reservation is used for production credential checks:
  // a transient failure in the compatibility API-wide limiter must not permit
  // guessing different accounts from one address across serverless instances.
  const IpStore = makeRateLimitStore(source, (options.namespace || "cf:security-auth:v1:") + "ip:", true);
  const ipCounter = new IpStore({ cache: 5000 });
  const ProbeStore = makeRateLimitStore(source, (options.namespace || "cf:security-auth:v1:") + "probe:", true);
  const probeCounter = new ProbeStore({});

  // Reserve per-account attempts across IPs / instances before expensive password
  // hashing. All submitted account identifiers (existing or not) have exactly
  // the same policy, and raw email addresses never become Redis keys.
  app.addHook("preHandler", async (req, reply) => {
    const path = req.routeOptions.url;
    if (req.method !== "POST" || !path || !Object.hasOwn(policies, path)) return;
    const policy = policies[path as keyof typeof policies];
    const body = req.body;
    // The auth route's own strict schema still decides validity.
    if (!body || typeof body !== "object" || Array.isArray(body)) return;
    const input = body as Record<string, unknown>;
    const submitted = policy.name === "login" && input.email === undefined
      ? loginIdentifier.safeParse(input.identifier)
      : accountIdentifier.safeParse(input.email);
    if (!submitted.success) return;
    const identifier = submitted.data.trim().toLowerCase();
    try {
      if (options.requireShared) {
        const ipKey = createHmac("sha256", options.signingSecret).update(policy.name + "\0" + rateLimitClientKey(req)).digest("hex");
        const ipMax = policy.name === "login" ? 10 : 5;
        const ip = await ipCounter.consume(ipKey, 60_000, ipMax);
        if (ip.current > ipMax) {
          return reply.code(429).header("Retry-After", String(Math.max(1, Math.ceil(ip.ttl / 1000))))
            .header("Cache-Control", "no-store").send({ error: "Too many attempts. Please try again later." });
        }
      }
      // Existing username/email aliases share the exact account counter.
      // Unknown usernames receive the same policy with no raw Redis key.
      let canonical = identifier;
      if (policy.name === "login" && !identifier.includes("@")) {
        if (options.resolveUsernameEmail) canonical = (await options.resolveUsernameEmail(identifier))?.toLowerCase() ?? identifier;
        else {
          const { query } = await import("../db/pool.js");
          const existing = await query<{email:string}>("SELECT email FROM users WHERE username=$1 LIMIT 1",[identifier]);
          canonical = existing.rows[0]?.email.toLowerCase() ?? identifier;
        }
      }
      const key = createHmac("sha256", options.signingSecret).update(policy.name + "\0" + canonical).digest("hex");
      const result = await counter.consume(key, policy.window, policy.max);
      if (result.current > policy.max) {
        // Only one evidence event at the atomic shared threshold; repeat denials
        // or worker-local fallback counters must not flood the audit database.
        if (result.shared && result.current === policy.max + 1 && options.recordBlocked) {
          try { await options.recordBlocked(req, { action: policy.name }); }
          catch { req.log.warn("Could not record rate-limit security event"); }
        }
        return reply.code(429).header("Retry-After", String(Math.max(1, Math.ceil(result.ttl / 1000))))
          .header("Cache-Control", "no-store").send({ error: "Too many attempts. Please try again later." });
      }
    } catch {
      // Keep the public site / signed refresh / logout available, but never
      // perform a new production password check with an instance-local counter.
      return reply.code(503).header("Retry-After", "30").header("Cache-Control", "no-store")
        .send({ error: "Sign-in is temporarily unavailable. Please retry shortly." });
    }
  });

  // A separate readiness endpoint exercises the exact counter script and TTL
  // permissions with a random key which expires after one second. It never
  // reads or touches account counters or exposes credentials/provider addresses.
  app.get("/api/health/security", async (_req, reply) => {
    let shared = false;
    try {
      const probe = await probeCounter.consume(randomUUID(), 1_000, 1);
      shared = probe.current === 1 && probe.ttl > 0;
    } catch (err) { source.reportFailure("rate_limit_readiness", err); }
    const ready = shared || !options.requireShared;
    return reply.code(ready ? 200 : 503).header("Cache-Control", "no-store").send({
      status: shared ? "ok" : "degraded",
      rateLimiter: shared ? "redis" : "memory",
      shared: shared,
      credentialChecksReady: ready
    });
  });
}
