import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import cookie from "@fastify/cookie";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL ??= "postgresql://postgres:postgres@127.0.0.1:5432/contentflow";
process.env.JWT_ACCESS_SECRET = "test-access-branding-123456";
process.env.JWT_REFRESH_SECRET = "test-refresh-branding-123456";
process.env.COOKIE_SECRET = "test-cookie-branding-123456";
process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.TOKEN_ENCRYPTION_KEY = "ab".repeat(32);
process.env.SESSION_SECRET = "test-only-branding-secret-never-deploy";
process.env.REVALIDATE_SECRET = "test-only-branding-revalidation";
const { adminRoutes } = await import("../src/routes/admin.js");
const { signAccessToken } = await import("../src/utils/crypto.js");
const { pool } = await import("../src/db/pool.js");
const { cache } = await import("../src/cache/redis.js");
const { resolveSiteLogo, resolveSiteFavicon, resolveThemedSiteLogo, resolveThemedSiteFavicon, safeBrandImage } = await import("../src/site-config.js");

test("branding settings persist, replace, clear and preserve other settings", async (t) => {
  const saved = new Map<string, unknown>();
  t.mock.method(pool, "query", async (sql: string, params: unknown[]) => {
    if (sql.startsWith("SELECT name, email, role FROM users")) return { rows: [{ name: "Test Admin", email: "admin@example.test", role: "admin" }], rowCount: 1 };
    assert.match(sql, /INSERT INTO settings/);
    saved.set(String(params[0]), JSON.parse(String(params[1])));
    return { rows: [], rowCount: 1 };
  });
  t.mock.method(cache, "bumpVersion", async () => 1);
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 200 }));
  const app = Fastify();
  await app.register(cookie);
  await app.register(adminRoutes);
  const token = await signAccessToken({ sub: "1", email: "admin@example.test", role: "admin", name: "Test Admin" });
  const headers = { authorization: `Bearer ${token}` };
  try {
    const save = (payload: object) => app.inject({ method: "PUT", url: "/api/admin/settings", headers, payload });
    assert.equal((await save({ logo_url: "/images/logo-v2.svg", favicon_url: "/images/icon.png" })).statusCode, 200);
    assert.deepEqual(Object.fromEntries(saved), { favicon_url: "/images/icon.png", logo_url: "/images/logo-v2.svg" });
    assert.equal((await save({ logo_url: "https://example.test/replaced-logo.png" })).statusCode, 200);
    assert.equal(saved.get("favicon_url"), "/images/icon.png");
    assert.equal(saved.get("logo_url"), "https://example.test/replaced-logo.png");
    assert.equal((await save({ logo_url: "javascript:alert(1)" })).statusCode, 400);
    assert.equal(saved.get("logo_url"), "https://example.test/replaced-logo.png");
    assert.equal((await save({ logo_url: "", favicon_url: "" })).statusCode, 200);
    assert.equal(saved.get("logo_url"), "");
    assert.equal(saved.get("favicon_url"), "");
    assert.equal(resolveSiteLogo("/images/logo.svg", "/images/site.svg"), "/images/site.svg");
    assert.equal(resolveSiteLogo("/images/custom.svg", "/images/site.svg"), "/images/custom.svg");
    assert.equal(resolveSiteLogo(undefined, ""), undefined);
    assert.equal(resolveSiteLogo("/images/custom.svg", ""), undefined);
    assert.equal(resolveSiteLogo(undefined, undefined), "/images/logo.svg");
    assert.equal(resolveSiteFavicon(""), undefined);
    assert.equal(resolveSiteFavicon(undefined), "/images/favicon.png");
    assert.equal(resolveSiteFavicon("/api/media/files/asset"), "/api/media/files/asset");
    assert.equal(safeBrandImage("//untrusted.test/logo.svg"), undefined);
    assert.equal((await save({ logo_url: "/light.svg", favicon_url: "/light.ico", dark_logo_url: "/dark.svg", dark_favicon_url: "/dark.ico" })).statusCode, 200);
    assert.equal(saved.get("dark_logo_url"), "/dark.svg");
    assert.equal(saved.get("dark_favicon_url"), "/dark.ico");
    assert.equal((await save({ dark_logo_url: "javascript:alert(1)" })).statusCode, 400);
    assert.equal((await save({ dark_favicon_url: "//untrusted.test/icon.ico" })).statusCode, 400);
    assert.equal(resolveThemedSiteLogo("/section.svg", "/light.svg", "/dark.svg", false), "/section.svg");
    assert.equal(resolveThemedSiteLogo("/section.svg", "/light.svg", "/dark.svg", true), "/dark.svg");
    assert.equal(resolveThemedSiteLogo(undefined, "/light.svg", "", true), "/light.svg");
    assert.equal(resolveThemedSiteLogo(undefined, "", "/dark.svg", false), undefined);
    assert.equal(resolveThemedSiteLogo(undefined, "", "/dark.svg", true), "/dark.svg");
    assert.equal(resolveThemedSiteFavicon("/light.ico", "/dark.ico", true), "/dark.ico");
    assert.equal(resolveThemedSiteFavicon("/light.ico", "/dark.ico", false), "/light.ico");
    assert.equal(resolveThemedSiteFavicon("/light.ico", "", true), "/light.ico");
    assert.equal((await save({ dark_logo_url: "", dark_favicon_url: "" })).statusCode, 200);
    assert.equal(saved.get("dark_logo_url"), "");
    assert.equal(saved.get("dark_favicon_url"), "");
    assert.equal(saved.get("logo_url"), "/light.svg");
    assert.equal(saved.get("favicon_url"), "/light.ico");
  } finally { await app.close(); }
});

test("newsletter headline uses truthful defaults and can be customized through admin settings", async (t) => {
  const { defaultSiteContact, siteContactSchema } = await import("../src/site-config.js");
  const { readHomepageConfig } = await import("../src/homepage.js");
  assert.equal(defaultSiteContact.newsletter_headline, "Subscribe to our newsletter!");
  assert.equal(siteContactSchema.parse({}).newsletter_headline, defaultSiteContact.newsletter_headline);
  assert.equal(readHomepageConfig({}).sidebar.newsletter.headline, null);
  const saved = new Map<string, unknown>();
  t.mock.method(pool, "query", async (sql: string, params: unknown[]) => {
    if (sql.startsWith("SELECT name, email, role FROM users")) return { rows: [{ name: "Test Admin", email: "admin@example.test", role: "admin" }], rowCount: 1 };
    assert.match(sql, /INSERT INTO settings/);
    saved.set(String(params[0]), JSON.parse(String(params[1])));
    return { rows: [], rowCount: 1 };
  });
  t.mock.method(cache, "bumpVersion", async () => 1);
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 200 }));
  const app = Fastify();
  await app.register(cookie);
  await app.register(adminRoutes);
  const token = await signAccessToken({ sub: "1", email: "admin@example.test", role: "admin", name: "Test Admin" });
  try {
    const custom = { ...defaultSiteContact, newsletter_headline: "Get our weekly editorial picks" };
    const response = await app.inject({ method: "PUT", url: "/api/admin/settings", headers: { authorization: `Bearer ${token}` }, payload: { site_contact: custom } });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(saved.get("site_contact"), custom);
    assert.equal(saved.size, 1);
  } finally {
    await app.close();
  }
});
