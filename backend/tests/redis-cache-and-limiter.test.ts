import assert from "node:assert/strict";
import { createServer, createConnection, type Socket } from "node:net";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import { Redis } from "ioredis";
import { makeRateLimitStore } from "../src/cache/rate-limit-store.js";

Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:1/fixture",
  CONTENTFLOW_USE_HOSTED_DATABASE: "false",
  NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:1",
  JWT_ACCESS_SECRET: "local-redis-fixture-access",
  JWT_REFRESH_SECRET: "local-redis-fixture-refresh",
  COOKIE_SECRET: "local-redis-fixture-cookie",
  ENCRYPTION_KEY: "0".repeat(64),
  TOKEN_ENCRYPTION_KEY: "1".repeat(64),
  SESSION_SECRET: "local-redis-fixture-only-session-secret",
  REVALIDATE_SECRET: "local-redis-fixture-refresh-secret",
  SCHEDULED_PUBLISHING_ENABLED: "false",
  GOOGLE_SEARCH_CONSOLE_API_ENABLED: "false",
  GA4_API_ENABLED: "false",
  GOOGLE_ADSENSE_API_ENABLED: "false",
  GOOGLE_AD_MANAGER_API_ENABLED: "false",
  GOOGLE_RECAPTCHA_API_ENABLED: "false"
});
const { CacheService } = await import("../src/cache/redis.js");
const { invalidateNextCache } = await import("../src/utils/revalidate.js");

async function fixture(source: InstanceType<typeof CacheService>, namespace: string) {
  const app = Fastify();
  await app.register(rateLimit, {
    max: 3, timeWindow: "1 minute", store: makeRateLimitStore(source, namespace)
  });
  app.get("/cache-fixture", async () => ({ ok: true }));
  app.get("/lower-limit", { config: { rateLimit: { max: 1 } } }, async () => ({ ok: true }));
  return app;
}

async function until(check: () => boolean, message: string): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if (check()) return;
    await sleep(50);
  }
  assert.fail(message);
}

test("memory fallback still enforces global and route-specific limits", async () => {
  const cache = new CacheService(null, false);
  const app = await fixture(cache, "fallback-test:");
  try {
    for (const expected of [200, 200, 200, 429]) {
      assert.equal((await app.inject("/cache-fixture")).statusCode, expected);
    }
    assert.equal((await app.inject("/lower-limit")).statusCode, 200);
    assert.equal((await app.inject("/lower-limit")).statusCode, 429);
  } finally {
    await app.close();
  }
});

test("actual Fastify manifest route preserves the default 120 request limit", async () => {
  const { buildApp } = await import("../src/app.js");
  const app = await buildApp();
  try {
    for (let i = 0; i < 120; i++) {
      assert.equal((await app.inject("/api/manifest")).statusCode, 200);
    }
    const limited = await app.inject("/api/manifest");
    assert.equal(limited.statusCode, 429);
    assert.ok(Number(limited.headers["retry-after"]) > 0);
  } finally {
    await app.close();
  }
});

test("Next refresh treats non-2xx and failed requests as unsuccessful", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 204 }));
  assert.equal(await invalidateNextCache({ scope: "global" }), true);
  assert.equal(fetch.mock.calls[0]?.arguments[1]?.redirect, "error");
  fetch.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  assert.equal(await invalidateNextCache({ scope: "settings" }), false);
  fetch.mock.mockImplementation(async () => { throw new DOMException("fixture", "TimeoutError"); });
  assert.equal(await invalidateNextCache({ scope: "post", slug: "fixture" }), false);
});

test("Fastify manifest and post list validate versions and ETags without using the database", async () => {
  const { buildApp } = await import("../src/app.js");
  const { cache } = await import("../src/cache/redis.js");
  const { postListRevision } = await import("../src/cache/public-content-version.js");
  const app = await buildApp();
  const version = await cache.getVersion();
  const revision = postListRevision(String(version), await cache.getPostVersion());
  const key = "cf:v" + revision + ':posts:list-v2:["","","","",1,2,null]';
  await cache.set(key, { items: [{ slug: "fixture" }], total: 1, page: 1, limit: 2 });
  try {
    const manifest = await app.inject("/api/manifest");
    assert.equal(manifest.json().revision, revision);
    assert.equal(manifest.headers["cache-control"], "no-cache");
    assert.equal((await app.inject({ url: "/api/manifest", headers: { "if-none-match": manifest.headers.etag } })).statusCode, 304);
    const posts = await app.inject("/api/posts?limit=2");
    assert.equal(posts.statusCode, 200);
    assert.equal(posts.headers["x-content-revision"], revision);
    const tagged = await app.inject({ url: "/api/posts?limit=2", headers: { "if-none-match": posts.headers.etag } });
    assert.equal(tagged.statusCode, 304);
    assert.equal(tagged.headers.etag, posts.headers.etag);
    await cache.bumpPostVersion("fixture");
    const updated = await app.inject({ url: "/api/manifest", headers: { "if-none-match": manifest.headers.etag } });
    assert.equal(updated.statusCode, 200);
    assert.equal(updated.json().version, version);
    assert.notEqual(updated.json().revision, revision);
  } finally {
    await cache.del(key);
    await app.close();
  }
});

test("admin cache route distinguishes scoped and global clears and surfaces a failed Next refresh", async (t) => {
  const [{ buildApp }, { cache }, { pool }, { signAccessToken }] = await Promise.all([
    import("../src/app.js"), import("../src/cache/redis.js"), import("../src/db/pool.js"), import("../src/utils/crypto.js")
  ]);
  let audits = 0;
  t.mock.method(pool, "query", async (sql: string) => {
    if (sql.includes("SELECT name, email, role FROM users")) {
      return { rows: [{ name: "Fixture", email: "fixture@example.invalid", role: "admin" }] };
    }
    if (sql.includes("INSERT INTO audit_logs")) { audits++; return { rows: [] }; }
    throw new Error("Unexpected query in database-free fixture");
  });
  const refresh = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  const token = await signAccessToken({ sub: "1", email: "fixture@example.invalid", role: "admin", name: "Fixture" });
  const app = await buildApp();
  const clear = (payload: object) => app.inject({
    method: "POST", url: "/api/admin/cache/clear", headers: { authorization: "Bearer " + token }, payload
  });
  try {
    const before = await cache.getVersion();
    assert.equal((await clear({ scope: "post" })).statusCode, 400);
    const scoped = await clear({ scope: "post", slug: "fixture-admin" });
    assert.equal(scoped.statusCode, 502);
    assert.equal(scoped.json().frontendRefreshed, false);
    assert.equal(await cache.getVersion(), before);
    assert.ok(await cache.getPostVersion("fixture-admin") > 0);
    assert.equal(await cache.getPostVersion("different-post"), 0);
    refresh.mock.mockImplementation(async () => new Response(null, { status: 204 }));
    assert.equal((await clear({ scope: "global" })).statusCode, 200);
    assert.ok(await cache.getVersion() > before);
    assert.equal(audits, 2);
  } finally {
    await app.close();
  }
});

// Run explicitly to exercise an already-running local Redis. Never uses the
// app's Redis database or content database, and never stops the actual server.
const redisPort = process.env.CONTENTFLOW_TEST_REDIS_PORT;
test("real Redis shares cache and rate limits and recovers after an isolated disconnect",
  { skip: !redisPort, timeout: 20_000 }, async () => {
    const port = Number(redisPort);
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
    const unique = "contentflow-redis-test:" + randomUUID() + ":";
    const generation = unique + "generation";
    const limitNamespace = unique + "limit:";
    // Proxy only this fixture's Redis connection so disconnect testing cannot
    // interrupt any existing app or Redis clients.
    const sockets = new Set<Socket>();
    let forward = true;
    const proxy = createServer((client) => {
      if (!forward) { client.destroy(); return; }
      const upstream = createConnection({ host: "127.0.0.1", port });
      sockets.add(client);
      sockets.add(upstream);
      const cleanup = () => {
        sockets.delete(client);
        sockets.delete(upstream);
        client.destroy();
        upstream.destroy();
      };
      client.on("error", cleanup).on("close", cleanup);
      upstream.on("error", cleanup).on("close", cleanup);
      client.pipe(upstream).pipe(client);
    });
    await new Promise<void>((resolve, reject) => {
      proxy.once("error", reject);
      proxy.listen(0, "127.0.0.1", resolve);
    });
    const address = proxy.address();
    assert.ok(address && typeof address !== "string");
    const proxied = new CacheService("redis://127.0.0.1:" + address.port + "/15", false, generation);
    const direct = new CacheService("redis://127.0.0.1:" + port + "/15", false, generation);
    const raw = new Redis("redis://127.0.0.1:" + port + "/15", { retryStrategy: () => null });
    raw.on("error", () => {});
    const app1 = await fixture(proxied, limitNamespace);
    const app2 = await fixture(direct, limitNamespace);
    const staleIp = "127.0.0.2";
    const keys = [generation, generation+":scopes", limitNamespace+"127.0.0.1", limitNamespace+staleIp];
    try {
      await until(() => proxied.isRedisConnected() && direct.isRedisConnected(), "fixture Redis did not connect");
      assert.equal(await raw.ping(), "PONG");
      const start = await proxied.getVersion();
      assert.equal(start, await direct.getVersion());
      const firstKey = unique + start + ":entry";
      keys.push(firstKey);
      await proxied.set(firstKey, { value: 31 }, 60);
      assert.deepEqual(await direct.get(firstKey), { value: 31 });
      const ttl = await raw.ttl(firstKey);
      assert.ok(ttl > 0 && ttl <= 60);

      for (const [app, expected] of [[app1, 200], [app2, 200], [app1, 200], [app2, 429]] as const) {
        assert.equal((await app.inject("/cache-fixture")).statusCode, expected);
      }
      const second = await proxied.bumpVersion();
      assert.ok(second > start);
      assert.equal(await raw.get(generation), String(second));
      assert.equal(await direct.getVersion(), second);
      // An in-flight fill of the old key cannot repopulate the new generation.
      await proxied.set(firstKey, { value: "late old response" }, 60);
      assert.equal(await direct.get(unique + second + ":entry"), null);
      assert.equal((await app1.inject("/cache-fixture")).statusCode, 429);
      const oldScope = await proxied.getPostVersion("one");
      const otherScope = await direct.getPostVersion("two");
      const oldDetail = unique + "post:" + oldScope + ":one";
      const otherDetail = unique + "post:" + otherScope + ":two";
      keys.push(oldDetail, otherDetail);
      await proxied.set(otherDetail, { untouched: true }, 60);
      await proxied.bumpPostVersion("one");
      assert.equal(await direct.getVersion(), second);
      const newScope = await direct.getPostVersion("one");
      assert.ok(newScope > oldScope);
      assert.equal(await direct.getPostVersion(), newScope);
      assert.equal(await direct.getPostVersion("two"), otherScope);
      await proxied.set(oldDetail, { late: true }, 60);
      assert.equal(await direct.get(unique + "post:" + newScope + ":one"), null);
      assert.deepEqual(await direct.get(otherDetail), { untouched: true });

      forward = false;
      for (const socket of sockets) socket.destroy();
      await until(() => !proxied.isRedisConnected(), "fixture did not detect a failed Redis connection");
      const offline = await proxied.bumpVersion();
      await proxied.bumpPostVersion("offline");
      assert.equal(await direct.getPostVersion("offline"), 0);
      assert.ok(offline > second);
      assert.equal(await raw.get(generation), String(second));
      for (let i = 0; i < 2; i++) {
        assert.equal((await app1.inject({ url: "/cache-fixture", remoteAddress: staleIp })).statusCode, 200);
      }

      forward = true;
      await until(() => proxied.isRedisConnected(), "fixture Redis did not reconnect automatically");
      const resumed = await proxied.getVersion();
      const recoveredScope = await proxied.getPostVersion("offline");
      assert.ok(recoveredScope > 0);
      assert.equal(await direct.getPostVersion("offline"), recoveredScope);
      assert.ok(resumed >= offline);
      assert.equal(await direct.getVersion(), resumed);
      assert.equal(await raw.get(generation), String(resumed));
      assert.equal((await app1.inject({ url: "/cache-fixture", remoteAddress: staleIp })).statusCode, 200);
      assert.equal((await app2.inject({ url: "/cache-fixture", remoteAddress: staleIp })).statusCode, 429);
    } finally {
      await Promise.all([app1.close(), app2.close()]);
      proxied.close();
      direct.close();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => proxy.close(() => resolve()));
      try { if (raw.status === "ready") await raw.unlink(...keys); }
      finally { raw.disconnect(); }
    }
  });
