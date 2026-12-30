import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { env } from "../src/config/env.js";
import { pool } from "../src/db/pool.js";
import { authRoutes } from "../src/routes/auth.js";
import { Recaptcha } from "../src/google/recaptcha.js";
import { sha256Hex, signAccessToken } from "../src/utils/crypto.js";

test("dashboard shell rejects fabricated hints, checks revocation, and preserves refresh-ready sessions", async t => {
  let active = true;
  const digest = sha256Hex("fixture refresh value");
  t.mock.method(pool, "query", async (sql: string, values: unknown[]) => {
    if (sql.includes("JOIN users u")) {
      assert.equal(values[0], digest);
      assert.match(sql, /revoked_at IS NULL/);
      assert.match(sql, /expires_at>NOW\(\)/);
      return { rows: active ? [{ exists: 1 }] : [] };
    }
    assert.match(sql, /SELECT name, email, role FROM users/);
    return { rows: [{ name: "Fixture", email: "fixture@example.test", role: "editor" }] };
  });
  const app = Fastify();
  t.after(() => app.close());
  await app.register(cookie, { secret: env.COOKIE_SECRET });
  await app.register(authRoutes, { recaptcha: new Recaptcha() });
  for (const value of ["1", "fabricated", "v1:" + digest]) {
    assert.equal((await app.inject({ url: "/api/auth/dashboard-session", cookies: { cf_admin_session: value } })).statusCode, 401);
  }
  const hint = app.signCookie("v1:" + digest);
  assert.equal((await app.inject({ url: "/api/auth/dashboard-session", cookies: { cf_admin_session: hint, cf_access_token: "expired" } })).statusCode, 204);
  active = false;
  assert.equal((await app.inject({ url: "/api/auth/dashboard-session", cookies: { cf_admin_session: hint } })).statusCode, 401);
  const access = await signAccessToken({ sub: "1", name: "Fixture", email: "fixture@example.test", role: "editor" });
  assert.equal((await app.inject({ url: "/api/auth/dashboard-session", cookies: { cf_admin_session: "1", cf_access_token: access } })).statusCode, 204);
});
