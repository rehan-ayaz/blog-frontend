import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import cookie from "@fastify/cookie";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL ??= "postgresql://postgres:postgres@127.0.0.1:5432/contentflow";
process.env.JWT_ACCESS_SECRET = "test-access-secret-avatars-123456";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret-avatars-123456";
process.env.COOKIE_SECRET = "test-cookie-secret-avatars-123456";
process.env.ENCRYPTION_KEY = "0123456789abcdef".repeat(4);
process.env.TOKEN_ENCRYPTION_KEY = "ab".repeat(32);
process.env.SESSION_SECRET = "test-only-avatar-secret-never-deploy";
process.env.REVALIDATE_SECRET = "test-only-avatar-revalidation";

const { avatarRoutes, gravatarUrl } = await import("../src/routes/avatars.js");
const { pool } = await import("../src/db/pool.js");
const { signAccessToken } = await import("../src/utils/crypto.js");

test("avatar routes keep email identifiers on the server and restrict private lookups", async (t) => {
  const app = Fastify();
  const email = "myemailaddress@example.com";
  const expectedHash = "84059b07d4be67b806386c0aad8070a23f18836bbaae342275dc0a83414c32ee";
  assert.equal(gravatarUrl(" MyEmailAddress@example.com "), `https://secure.gravatar.com/avatar/${expectedHash}?s=200&d=404&r=g`);
  const query = t.mock.method(pool, "query", async (sql: string, [id]: [number | string]) => ({
    rows: Number(id) === 1 ? [sql.startsWith("SELECT name, email, role FROM users") ? { email, name: "Avatar Test", role: "author" } : { email }] : []
  }));
  let providerStatus = 200;
  const fetchAvatar = t.mock.fn(async (url: string | URL | Request, options?: RequestInit) => {
    assert.ok(String(url).includes(expectedHash));
    assert.equal(options?.redirect, "error");
    return new Response(providerStatus === 200 ? new Uint8Array([137, 80, 78, 71]) : null, {
      status: providerStatus,
      headers: { "Content-Type": "image/png" }
    });
  });
  await app.register(cookie);
  await app.register(avatarRoutes, { fetchAvatar });
  try {
    const approved = await app.inject({ url: "/api/avatars/comment/1" });
    assert.equal(approved.statusCode, 200);
    assert.equal(approved.headers["content-type"], "image/png");
    assert.equal(approved.body.includes(email), false);
    assert.match(String(query.mock.calls[0].arguments[0]), /c.status = 'approved'.*p.status = 'published'/);

    assert.equal((await app.inject({ url: "/api/avatars/comment/2" })).statusCode, 404);
    assert.equal((await app.inject({ url: "/api/admin/avatars/me" })).statusCode, 401);
    assert.equal(fetchAvatar.mock.callCount(), 1);
    const token = await signAccessToken({ sub: "1", email, role: "author", name: "Avatar Test" });
    const headers = { authorization: `Bearer ${token}` };
    assert.equal((await app.inject({ url: "/api/admin/avatars/2", headers })).statusCode, 404);
    assert.equal(query.mock.calls.filter(({ arguments: [sql] }) => !String(sql).startsWith("SELECT name, email, role FROM users")).length, 2);
    const own = await app.inject({ url: "/api/admin/avatars/me", headers });
    assert.equal(own.statusCode, 200);
    assert.equal(own.headers["cache-control"], "private, no-store");

    providerStatus = 404;
    assert.equal((await app.inject({ url: "/api/avatars/author/1" })).statusCode, 404);
  } finally {
    await app.close();
  }
});
