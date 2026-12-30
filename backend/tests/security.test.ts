import assert from "node:assert/strict";
import test from "node:test";

// Set deterministic test env vars before importing app modules
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:5432/contentflow";
process.env.JWT_ACCESS_SECRET = "test-access-secret-1234567890123456";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret-1234567890123456";
process.env.COOKIE_SECRET = "test-cookie-secret-1234567890123456";
process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.TOKEN_ENCRYPTION_KEY = "ab".repeat(32);
process.env.SESSION_SECRET = "test-only-oauth-state-secret-please-never-deploy";
process.env.REVALIDATE_SECRET = "test-only-revalidation-secret";
process.env.CORS_ORIGINS = "http://localhost:3000";

const { buildApp } = await import("../src/app.js");
const { cache } = await import("../src/cache/redis.js");
const {
  decryptSecret,
  encryptSecret,
  hashPassword,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyPassword,
  verifyRefreshToken
} = await import("../src/utils/crypto.js");
const { sanitizeBlogHtml, sanitizeHeadSnippet } = await import("../src/utils/sanitize.js");
const { defaultDesignSystem, designSystemSchema } = await import("../src/design-system.js");

test("design settings validate colors and allowlisted fonts for both surfaces", () => {
  const settings = structuredClone(defaultDesignSystem);
  settings.site.primary = "#2563EB";
  settings.admin.darkSurface = "#15241A";
  const parsed = designSystemSchema.parse(settings);
  assert.equal(parsed.site.primary, "#2563eb");
  assert.equal(parsed.admin.darkSurface, "#15241a");
  assert.equal(parsed.admin.followSitePrimary, true);

  settings.site.primary = "url(https://example.com/color)";
  assert.equal(designSystemSchema.safeParse(settings).success, false);
  assert.equal(designSystemSchema.safeParse({ ...parsed, admin: { ...parsed.admin, bodyFont: "custom-font" } }).success, false);
});

test("website palette fills defaults on older settings and validates custom section and dark colors", () => {
  const { section, dark, success, danger, warning, ...legacySite } = defaultDesignSystem.site;
  const legacy = designSystemSchema.parse({
    site: { ...legacySite, primary: "#123456" }, admin: defaultDesignSystem.admin
  });
  assert.equal(legacy.site.primary, "#123456");
  assert.equal(legacy.site.section, section);
  assert.deepEqual(legacy.site.dark, dark);
  assert.deepEqual([legacy.site.success, legacy.site.danger, legacy.site.warning], [success, danger, warning]);

  const site = { ...legacy.site, section: "#E5EAF0", dark: { ...dark, field: "#182734" } };
  const saved = designSystemSchema.parse({ ...legacy, site });
  assert.equal(saved.site.section, "#e5eaf0");
  assert.equal(saved.site.dark.field, "#182734");
  assert.equal(designSystemSchema.safeParse({ ...legacy, site: { ...site, dark: { ...dark, field: "red" } } }).success, false);
});

test("password hashing and verification", () => {
  const hash = hashPassword("StrongPass!2026");
  assert.equal(verifyPassword("StrongPass!2026", hash), true);
  assert.equal(verifyPassword("WrongPass", hash), false);
});

test("AES-256-GCM encryption and decryption at rest", () => {
  const secret = "sk-live-super-secret-api-key";
  const encrypted = encryptSecret(secret);
  assert.notEqual(encrypted, secret);
  assert.equal(decryptSecret(encrypted), secret);
});

test("JWT access and refresh token signing, verification, and rotation jti", async () => {
  const token = await signAccessToken({
    sub: "1",
    email: "alex@contentflow.io",
    role: "admin",
    name: "Alex Morgan"
  });
  const verified = await verifyAccessToken(token);
  assert.equal(verified.sub, "1");
  assert.equal(verified.role, "admin");

  const r1 = await signRefreshToken(1, "jti-1");
  const r2 = await signRefreshToken(1, "jti-2");
  const p1 = await verifyRefreshToken(r1);
  const p2 = await verifyRefreshToken(r2);
  assert.equal(p1.jti, "jti-1");
  assert.equal(p2.jti, "jti-2");
  assert.notEqual(r1, r2);
});

test("XSS sanitization strips scripts from blog HTML and custom head snippets", () => {
  const dirtyHtml = `<p>Hello</p><script>alert(1)</script><a href="https://example.com" onclick="alert(2)">Link</a>`;
  const cleanHtml = sanitizeBlogHtml(dirtyHtml);
  assert.equal(cleanHtml.includes("<script>"), false);
  assert.equal(cleanHtml.includes("onclick"), false);
  assert.equal(cleanHtml.includes("Hello"), true);

  const dirtyHead = `<meta name="google-site-verification" content="abc" /><script>evil()</script>`;
  const cleanHead = sanitizeHeadSnippet(dirtyHead);
  assert.equal(cleanHead.includes("<script>"), false);
  assert.equal(cleanHead.includes("google-site-verification"), true);
});

test("Per-blog and global cache invalidation bumps version and clears keys", async () => {
  const vBefore = await cache.getVersion();
  await cache.set(`cf:v${vBefore}:post:test-slug`, { title: "Cached" }, 60);
  assert.deepEqual(await cache.get(`cf:v${vBefore}:post:test-slug`), { title: "Cached" });

  await cache.del(`cf:v${vBefore}:post:test-slug`);
  assert.equal(await cache.get(`cf:v${vBefore}:post:test-slug`), null);

  await cache.set(`cf:v${vBefore}:posts:list`, { items: [1] }, 60);
  const vAfter = await cache.bumpVersion();
  assert.equal(vAfter > vBefore, true);
  assert.equal(await cache.get(`cf:v${vBefore}:posts:list`), null);
});

test("CORS blocks disallowed origin, auth protects admin routes, and rate limit enforces 429", async () => {
  const app = await buildApp();
  const blocked = await app.inject({
    method: "GET",
    url: "/api/manifest",
    headers: { origin: "https://evil.example.com" }
  });
  assert.equal(blocked.statusCode, 403);

  const allowed = await app.inject({
    method: "GET",
    url: "/api/manifest",
    headers: { origin: "http://localhost:3000" }
  });
  assert.equal(allowed.statusCode, 200);
  assert.equal(allowed.headers["access-control-allow-origin"], "http://localhost:3000");

  const unauthAdmin = await app.inject({
    method: "GET",
    url: "/api/admin/overview"
  });
  assert.equal(unauthAdmin.statusCode, 401);

  // Rate limit test on POST /api/contact (max 5 / minute)
  let hit429 = false;
  for (let i = 0; i < 7; i++) {
    const res = await app.inject({
      method: "POST",
      url: "/api/contact",
      payload: { name: "Test", email: "bad-email", subject: "Hi", message: "Short" }
    });
    if (res.statusCode === 429) {
      hit429 = true;
      break;
    }
  }
  assert.equal(hit429, true);

  await app.close();
});
