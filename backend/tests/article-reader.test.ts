import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import cookie from "@fastify/cookie";

Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:1/test",
  NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
  JWT_ACCESS_SECRET: "test-access-secret-reader-123456",
  JWT_REFRESH_SECRET: "test-refresh-secret-reader-123456",
  COOKIE_SECRET: "test-cookie-secret-reader-123456",
  ENCRYPTION_KEY: "0123456789abcdef".repeat(4),
  TOKEN_ENCRYPTION_KEY: "ab".repeat(32),
  SESSION_SECRET: "test-only-reader-secret-never-deploy",
  REVALIDATE_SECRET: "test-only-reader-revalidation"
});

const { articleReaderRoutes } = await import("../src/routes/article-reader.js");
const { defaultReaderSettings } = await import("../src/article-reader.js");
const { pool } = await import("../src/db/pool.js");
const { signAccessToken } = await import("../src/utils/crypto.js");

test("Article Reader requires an administrator and validates input, revisions and cache invalidation", async (t) => {
  const app = Fastify();
  await app.register(cookie);
  await app.register(articleReaderRoutes);
  const url = "/api/admin/article-reader";
  const signed = async (role: string) => ({
    authorization: `Bearer ${await signAccessToken({ sub: role === "author" ? "2" : "1", email: "test@example.test", role, name: "Reader test" })}`
  });
  const author = await signed("author");
  const admin = await signed("admin");
  const settings = { ...defaultReaderSettings, enabled: true };
  let saved: { value: typeof settings; updated_at: Date; revision: string } | undefined;
  let offline = false;
  const db = t.mock.method(pool, "query", async (sql: string, params?: unknown[]) => {
    if (sql.startsWith("SELECT name, email, role FROM users")) return { rows: [{ name: "Reader test", email: "test@example.test", role: params?.[0] === "2" ? "author" : "admin" }] };
    if (offline) throw new Error("private database details");
    if (sql.startsWith("SELECT")) return { rows: saved ? [saved] : [] };
    assert.match(sql, /INSERT INTO audit_logs/);
    if (params?.[1] !== (saved?.revision ?? null)) return { rows: [] };
    saved = { value: JSON.parse(String(params?.[0])), updated_at: new Date(0), revision: "revision-one" };
    return { rows: [saved] };
  });
  const invalidate = t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    assert.deepEqual(JSON.parse(String(init.body)), { scope: "settings" });
    return new Response(null, { status: 200 });
  });
  try {
    assert.equal((await app.inject({ url })).statusCode, 401);
    assert.equal((await app.inject({ url, headers: author })).statusCode, 403);
    assert.equal((await app.inject({ method: "PUT", url, headers: author, payload: { settings, revision: null } })).statusCode, 403);
    assert.equal(db.mock.calls.filter(({ arguments: [sql] }) => !String(sql).startsWith("SELECT name, email, role FROM users")).length, 0);
    const defaults = await app.inject({ url, headers: admin });
    assert.deepEqual(defaults.json(), { settings: defaultReaderSettings, updatedAt: null, revision: null });
    const bad = await app.inject({ method: "PUT", url, headers: admin, payload: { settings: { ...settings, speed: 5 }, revision: null } });
    assert.equal(bad.statusCode, 400);
    const put = await app.inject({ method: "PUT", url, headers: admin, payload: { settings, revision: null } });
    assert.equal(put.statusCode, 200);
    assert.deepEqual((await app.inject({ url, headers: admin })).json().settings, settings);
    assert.equal((await app.inject({ method: "PUT", url, headers: admin, payload: { settings, revision: null } })).statusCode, 409);
    assert.equal(invalidate.mock.callCount(), 1);
    offline = true;
    const error = await app.inject({ url, headers: admin });
    assert.equal(error.statusCode, 500);
    assert.doesNotMatch(error.body, /private database details/);
  } finally {
    await app.close();
  }
});
