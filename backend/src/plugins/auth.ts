import type { FastifyReply, FastifyRequest } from "fastify";
import { query } from "../db/pool.js";
import { verifyAccessToken, type AccessTokenPayload } from "../utils/crypto.js";

declare module "fastify" {
  interface FastifyRequest {
    authUser?: AccessTokenPayload;
  }
}

export const accountRoles = ["admin", "editor", "author", "contributor", "subscriber"] as const;

export async function authenticate(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const cookieToken = req.cookies.cf_access_token;
  const header = req.headers.authorization;
  const bearerToken = header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined;
  const token = cookieToken || bearerToken;

  if (!token) {
    reply.code(401).send({ error: "Authentication required" });
    return;
  }

  let user: AccessTokenPayload;
  try {
    user = await verifyAccessToken(token);
  } catch {
    reply.code(401).send({ error: "Invalid or expired access token" });
    return;
  }

  if (!/^\d+$/.test(user.sub) || Number(user.sub) < 1 || Number(user.sub) > 2147483647) {
    reply.code(401).send({ error: "Invalid session" });
    return;
  }
  const { rows: [account] } = await query<{ name: string; email: string; role: string }>(
    "SELECT name, email, role FROM users WHERE id = $1 AND status = 'active'", [user.sub]
  );
  if (!account) {
    reply.code(401).send({ error: "Invalid session" });
    return;
  }
  // Already issued tokens keep their session through the equivalent Administrator migration.
  const tokenRole = user.role === "super_admin" ? "admin" : user.role;
  if (account.role !== tokenRole) {
    reply.code(403).send({ error: "Your permissions changed. Sign in again." });
    return;
  }
  req.authUser = { sub: user.sub, ...account };

  const path = req.routeOptions.url ?? "";
  if (!path.startsWith("/api/admin/")) return;
  if (["admin", "editor"].includes(account.role)) return;

  // Non-editorial accounts never acquire access merely because a route authenticates.
  const staffWriter = account.role === "author" || account.role === "contributor";
  const reading = req.method === "GET" || req.method === "HEAD";
  const allowedWriterRoute =
    (path === "/api/admin/posts" && (reading || req.method === "POST")) ||
    (path === "/api/admin/posts/:id" && (reading || req.method === "PUT")) ||
    (reading && ["/api/admin/posts/:id/revisions", "/api/admin/author-options", "/api/admin/search"].includes(path));
  // This endpoint independently enforces self-only access for non-admins.
  const selfAvatar = reading && path === "/api/admin/avatars/:id";
  if (!selfAvatar && (!staffWriter || !allowedWriterRoute)) {
    reply.code(403).send({ error: "Insufficient permissions" });
  }
}

export function requireRole(allowedRoles: string[]) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!req.authUser) {
      reply.code(401).send({ error: "Authentication required" });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      reply.code(403).send({ error: "Insufficient permissions" });
    }
  };
}
