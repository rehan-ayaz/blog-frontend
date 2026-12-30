import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import cookie from "@fastify/cookie";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:1/test";
process.env.REDIS_URL = "redis://127.0.0.1:1";
process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3000";
process.env.GOOGLE_SEARCH_CONSOLE_SITE_ORIGIN = "https://public-contentflow.example.test";
process.env.JWT_ACCESS_SECRET = "test-google-methods-access-12345";
process.env.JWT_REFRESH_SECRET = "test-google-methods-refresh-12345";
process.env.COOKIE_SECRET = "test-google-methods-cookie-12345";
process.env.ENCRYPTION_KEY = "0123456789abcdef".repeat(4);
process.env.TOKEN_ENCRYPTION_KEY = "ab".repeat(32);
process.env.SESSION_SECRET = "test-only-google-methods-session-secret";
process.env.REVALIDATE_SECRET = "test-only-google-methods-revalidate";
for (const flag of ["GOOGLE_SEARCH_CONSOLE_API_ENABLED", "GA4_API_ENABLED", "GOOGLE_ADSENSE_API_ENABLED", "GOOGLE_AD_MANAGER_API_ENABLED", "GOOGLE_RECAPTCHA_API_ENABLED"]) process.env[flag] = "false";

const { defaultWebsiteSettings, websiteSettings, isGoogleVerificationFile } = await import("../src/google/website-contracts.js");
const { applyWebsiteSettings, adsTxt, googleVerificationFile } = await import("../src/google/website.js");
const { emptyGoogleConfig, publicGoogleConfig } = await import("../src/google/contracts.js");
const { recaptchaUpdate } = await import("../src/google/recaptcha-contracts.js");
const { googleRoutes } = await import("../src/routes/google.js");
const { pool } = await import("../src/db/pool.js");
const { signAccessToken } = await import("../src/utils/crypto.js");
const filename = "google0123456789abcdef.html";
const fileBody = `google-site-verification: ${filename}\n`;
const root = "https://public-contentflow.example.test/";
const copyConfig = () => ({ ...emptyGoogleConfig, placements: [] as typeof emptyGoogleConfig.placements });

function gsc(method: "meta"|"file"|"dns"|"ga4"|"gtm", extra: Record<string,unknown> = {}) {
  return { ...defaultWebsiteSettings("search_console"), enabled:true, propertyUrl:root, method, ...extra };
}

test("all five Search Console methods validate; verification files accept only matching Google markers", () => {
  assert.ok(websiteSettings.safeParse(gsc("meta", { token:"example_token" })).success);
  assert.ok(websiteSettings.safeParse(gsc("dns", { token:"example_token" })).success);
  assert.ok(websiteSettings.safeParse(gsc("file", { filename, fileBody })).success);
  assert.ok(websiteSettings.safeParse(gsc("ga4")).success);
  assert.ok(websiteSettings.safeParse(gsc("gtm")).success);
  assert.equal(isGoogleVerificationFile("../"+filename, fileBody), false);
  assert.equal(isGoogleVerificationFile(filename, fileBody+"<script>alert(1)</script>"), false);
  assert.equal(websiteSettings.safeParse(gsc("file", { filename, fileBody:"<script>bad</script>" })).success, false);
  assert.equal(websiteSettings.safeParse(gsc("meta", { token:"<script>bad</script>" })).success, false);
});

test("verification file is exposed only when enabled and the saved filename matches", async (t) => {
  let saved: unknown = gsc("file", { filename, fileBody });
  t.mock.method(pool, "query", async () => ({ rows: [{ website_settings:saved }] }));
  assert.equal(await googleVerificationFile(filename), fileBody);
  assert.equal(await googleVerificationFile("googleaaaaaaaaaaaaaaaa.html"), null);
  assert.equal(await googleVerificationFile("../"+filename), null);
  const enabled = saved as object;
  saved = { ...enabled, propertyUrl: "http://localhost:3000/" };
  assert.equal(await googleVerificationFile(filename), null);
  saved = { ...enabled, enabled:false };
  assert.equal(await googleVerificationFile(filename), null);
});

test("existing GA4 settings stay compatible; direct CMS and GTM are exclusive", () => {
  const base = { ...defaultWebsiteSettings("ga4"), enabled:true, measurementId:"G-ABCDE12345" };
  const previous = websiteSettings.parse(base);
  const direct = copyConfig(); applyWebsiteSettings(direct, previous);
  assert.equal(direct.analytics?.gtmId, undefined);
  const gtm = websiteSettings.parse({ ...base, method:"gtm", useGtm:true, gtmId:"GTM-ABCDE" });
  const tag = copyConfig(); applyWebsiteSettings(tag, gtm);
  assert.equal(tag.analytics?.gtmId, "GTM-ABCDE");
  assert.equal(websiteSettings.safeParse({ ...base, method:"direct", useGtm:true }).success, false);
});

test("AdSense ownership proof and seller records do not enable ads", async (t) => {
  const sense = websiteSettings.parse({ ...defaultWebsiteSettings("adsense"), publisherId:"ca-pub-1234567890123456", verificationMeta:true, manageAdsTxt:true, existingAdsTxt:"example.com, 111, DIRECT" });
  const manager = websiteSettings.parse({ ...defaultWebsiteSettings("ad_manager"), existingAdsTxt:"example.com, 111, DIRECT\nother.com, 222, RESELLER" });
  const config = copyConfig(); applyWebsiteSettings(config, sense);
  assert.equal(config.adsense, null);
  assert.equal(config.adsenseVerification, "ca-pub-1234567890123456");
  assert.ok(publicGoogleConfig.safeParse(config).success);
  t.mock.method(pool,"query",async()=>({ rows:[{ service:"adsense", website_settings:sense },{service:"ad_manager", website_settings:manager}] }));
  const text = await adsTxt();
  assert.equal(text.split("example.com, 111, DIRECT").length, 2);
  assert.match(text,/other\.com, 222, RESELLER/);
  assert.match(text,/google\.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0/);
});

test("Ad Manager GTM mode requires a valid container; public config never combines it with invalid IDs", () => {
  const manager = { ...defaultWebsiteSettings("ad_manager"), enabled:true, networkCode:"1234", deployment:"gtm", gtmId:"GTM-ABCDE", placements:[{ id:"slot-1", name:"Sample slot", enabled:true, position:"sidebar", paragraph:2, pages:[], device:"both", path:"/news", containerId:"google-ad-slot1", desktop:[], tablet:[], mobile:[] }] };
  const parsed = websiteSettings.parse(manager);
  const cfg = copyConfig(); applyWebsiteSettings(cfg, parsed);
  assert.equal(cfg.adManager?.gtmId,"GTM-ABCDE");
  assert.ok(publicGoogleConfig.safeParse(cfg).success);
  assert.equal(websiteSettings.safeParse({ ...manager, gtmId:"<script>" }).success,false);
});

test("all four reCAPTCHA modes accept typed settings without auto-enabling protection", () => {
  for (const version of ["v2_checkbox","v2_invisible","v3","enterprise"]) assert.ok(recaptchaUpdate.safeParse({ enabled:false, siteKey:"", version, failureAction:"retry", developmentOnly:false, minimumScore:.5, forms:["contact"] }).success);
  assert.equal(recaptchaUpdate.safeParse({ enabled:true, siteKey:"", version:"v3", failureAction:"retry", developmentOnly:false, minimumScore:.5, forms:["contact"] }).success,false);
});

test("Google integrations accept Administrator sessions through the legacy role migration", async (t) => {
  const app = Fastify();
  let checked = 0;
  t.mock.method(pool,"query",async(sql:string, params?:unknown[])=>{
    if (sql.startsWith("SELECT name, email, role FROM users")) {
      const id = Number(params?.[0]);
      const role = id === 1 || id === 2 ? "admin" : id === 4 ? "editor" : null;
      return { rows: role ? [{ role, name: "Test", email: "test@example.test" }] : [], rowCount: role ? 1 : 0 };
    }
    if (sql.includes("SELECT 1 FROM users")) {
      checked++;
      assert.match(sql,/role = 'admin'/);
      assert.match(sql,/status='active'/);
      return {rowCount: params?.[0]===1 || params?.[0]===2 ? 1 : 0, rows: []};
    }
    return {rowCount:0,rows:[]};
  });
  await app.register(cookie);
  await app.register(googleRoutes, {});
  const call = async (id:number, role:string) => app.inject({ url:"/api/admin/google/integrations", headers:{authorization:`Bearer ${await signAccessToken({sub:String(id), email:"test@example.test", name:"Test", role})}`} });
  try {
    assert.equal((await call(1,"super_admin")).statusCode,200);
    assert.equal((await call(2,"admin")).statusCode,200);
    assert.equal((await call(1,"editor")).statusCode,403);
    assert.equal((await call(3,"super_admin")).statusCode,401);
    assert.equal((await call(4,"super_admin")).statusCode,403);
    assert.equal(checked,2);
  } finally { await app.close(); }
});
