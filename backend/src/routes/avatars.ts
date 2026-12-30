import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { query } from "../db/pool.js";
import { authenticate } from "../plugins/auth.js";

const avatarId = z.coerce.number().int().positive().max(2147483647);
const imageTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);
const maxBytes = 512 * 1024;

export function gravatarUrl(email: string) {
  const hash = createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
  return `https://secure.gravatar.com/avatar/${hash}?s=200&d=404&r=g`;
}

function unavailable(reply: FastifyReply) {
  return reply.header("Cache-Control", "private, no-store").code(404).send();
}

async function sendAvatar(email: string | undefined, reply: FastifyReply, fetchAvatar: typeof fetch, cacheable: boolean) {
  if (!email) return unavailable(reply);
  const cacheControl = cacheable ? "private, max-age=60" : "private, no-store";
  try {
    const response = await fetchAvatar(gravatarUrl(email), { redirect: "error", signal: AbortSignal.timeout(2500) });
    const type = response.headers.get("content-type")?.split(";")[0];
    if (!response.ok || !type || !imageTypes.has(type) || !response.body) {
      await response.body?.cancel();
      if (response.status === 404) return reply.header("Cache-Control", cacheControl).code(404).send();
      return unavailable(reply);
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) {
        await reader.cancel();
        return unavailable(reply);
      }
      chunks.push(value);
    }
    if (!size) return unavailable(reply);
    return reply.type(type).header("Cache-Control", cacheControl).send(Buffer.concat(chunks, size));
  } catch {
    return unavailable(reply);
  }
}

export async function avatarRoutes(app: FastifyInstance, { fetchAvatar = fetch }: { fetchAvatar?: typeof fetch } = {}) {
  app.get<{ Params: { id: string } }>("/api/avatars/comment/:id", async (req, reply) => {
    const id = avatarId.safeParse(req.params.id);
    if (!id.success) return unavailable(reply);
    const { rows } = await query<{ email: string }>(
      `SELECT c.author_email AS email FROM comments c JOIN posts p ON p.id = c.post_id
       WHERE c.id = $1 AND c.status = 'approved' AND p.status = 'published'`, [id.data]
    );
    return sendAvatar(rows[0]?.email, reply, fetchAvatar, true);
  });

  app.get<{ Params: { id: string } }>("/api/avatars/author/:id", async (req, reply) => {
    const id = avatarId.safeParse(req.params.id);
    if (!id.success) return unavailable(reply);
    const { rows } = await query<{ email: string }>(
      `SELECT u.email FROM users u WHERE u.id = $1 AND u.status = 'active'
       AND EXISTS (SELECT 1 FROM posts p WHERE p.author_id = u.id AND p.status = 'published')`, [id.data]
    );
    return sendAvatar(rows[0]?.email, reply, fetchAvatar, true);
  });

  app.get<{ Params: { id: string } }>("/api/admin/avatars/:id", { preHandler: [authenticate] }, async (req, reply) => {
    const id = avatarId.safeParse(req.params.id === "me" ? req.authUser?.sub : req.params.id);
    if (!id.success) return unavailable(reply);
    const canView = String(id.data) === req.authUser?.sub || req.authUser?.role === "admin";
    if (!canView) return unavailable(reply);
    const { rows } = await query<{ email: string }>("SELECT email FROM users WHERE id = $1", [id.data]);
    return sendAvatar(rows[0]?.email, reply, fetchAvatar, false);
  });
}
