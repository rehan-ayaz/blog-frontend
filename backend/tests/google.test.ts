import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import dotenv from "dotenv";
import { Client } from "pg";
import type { LightMyRequestResponse } from "fastify";
import type { GoogleIntegrationSummary, GoogleService, GoogleSettings } from "../src/google/contracts.js";

const postgresBin = process.env.GOOGLE_TEST_POSTGRES_BIN;
const local = postgresBin ? dotenv.parse(readFileSync(new URL("../.env", import.meta.url))) : undefined;
const postgres = new URL(local?.DATABASE_URL ?? "postgresql://postgres@127.0.0.1:5432/postgres");
if (!["localhost", "127.0.0.1"].includes(postgres.hostname)) throw new Error("The recovery test requires a loopback PostgreSQL server.");

const suffix = randomBytes(6).toString("hex");
const sourceDb = `cf_google_test_${suffix}`;
const restoredDb = `cf_google_restore_${suffix}`;
const dbUrl = (name: string) => {
  const uri = new URL(postgres);
  uri.pathname = `/${name}`;
  return uri.toString();
};

const oauthSecret = randomBytes(24).toString("hex");
const recaptchaKey = randomBytes(24).toString("hex");
Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: dbUrl(sourceDb),
  REDIS_URL: "redis://127.0.0.1:1",
  NEXT_PUBLIC_SITE_URL: "https://content.example.com",
  CORS_ORIGINS: "http://localhost:3000",
  JWT_ACCESS_SECRET: randomBytes(32).toString("hex"),
  JWT_REFRESH_SECRET: randomBytes(32).toString("hex"),
  COOKIE_SECRET: randomBytes(32).toString("hex"),
  ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  SESSION_SECRET: randomBytes(32).toString("hex"),
  REVALIDATE_SECRET: randomBytes(32).toString("hex"),
  GOOGLE_CLIENT_ID: "contentflow-tests.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: oauthSecret,
  GOOGLE_REDIRECT_URI: "http://localhost:4000/api/admin/google/oauth/callback",
  GOOGLE_SEARCH_CONSOLE_API_ENABLED: "true",
  GA4_API_ENABLED: "true",
  GOOGLE_ADSENSE_API_ENABLED: "true",
  GOOGLE_AD_MANAGER_API_ENABLED: "true",
  GOOGLE_RECAPTCHA_API_ENABLED: "true",
  GOOGLE_RECAPTCHA_PROJECT_ID: "contentflow-test",
  GOOGLE_RECAPTCHA_API_KEY: recaptchaKey
});

const { parseEnvironment } = await import("../src/config/env.js");
const { GoogleClient, openGoogleToken, sealGoogleToken } = await import("../src/google/client.js");

test("Google configuration validates enabled credentials and redacts invalid values", () => {
  const config = parseEnvironment(process.env);
  assert.equal(config.GA4_API_ENABLED, true);
  const invalid = "test-sensitive-value!";
  assert.throws(
    () => parseEnvironment({ ...process.env, GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: invalid }),
    (error) => String(error).includes("GOOGLE_CLIENT_ID") && String(error).includes("GOOGLE_CLIENT_SECRET") && !String(error).includes(invalid)
  );
  assert.throws(() => parseEnvironment({ ...process.env, NODE_ENV: "production" }), /GOOGLE_REDIRECT_URI/);
  assert.throws(() => parseEnvironment({ ...process.env, TOKEN_ENCRYPTION_KEY: process.env.ENCRYPTION_KEY }), /TOKEN_ENCRYPTION_KEY/);
  assert.throws(() => parseEnvironment({ ...process.env, GOOGLE_ADSENSE_API_ENABLED: "yes" }), /GOOGLE_ADSENSE_API_ENABLED/);
  assert.throws(() => parseEnvironment({ ...process.env, GOOGLE_RECAPTCHA_API_KEY: "" }), /GOOGLE_RECAPTCHA_API_KEY/);
});

test("each Google refresh token uses a fresh IV and is authenticated to its service and account", () => {
  const refreshToken = "fixture-refresh-token";
  const first = sealGoogleToken(refreshToken, "ga4", "account-a");
  const second = sealGoogleToken(refreshToken, "ga4", "account-a");
  assert.notEqual(first, second);
  assert.equal(openGoogleToken(first, "ga4", "account-a"), refreshToken);
  assert.throws(() => openGoogleToken(first, "ga4", "account-b"));
  assert.throws(() => openGoogleToken(first, "adsense", "account-a"));
  const [version, iv, tag, ciphertext] = first.split(".");
  const tampered = Buffer.from(ciphertext!, "base64url");
  tampered[0] ^= 255;
  assert.throws(() => openGoogleToken([version, iv, tag, tampered.toString("base64url")].join("."), "ga4", "account-a"));
});

const accounts = { email: "admin@example.com", subject: "google-user-100" };
const scopes: Record<GoogleService, string> = { search_console: "webmasters.readonly", ga4: "analytics.readonly", adsense: "adsense.readonly", ad_manager: "admanager.readonly" };
const site = "https://content.example.com";
const accountId = "pub-1234567890123456";
const publisherId = `ca-${accountId}`;
const measurementId = "G-TEST12345";
const settings: Record<GoogleService, GoogleSettings> = {
  search_console: { service: "search_console", enabled: true, propertyUrl: `${site}/`, verificationToken: "fixture-site-verification" },
  ga4: { service: "ga4", enabled: true, propertyId: "72", streamId: "73", measurementId, sendPageViews: true },
  adsense: { service: "adsense", enabled: true, accountId, publisherId, websiteDomain: "content.example.com", autoAds: false, placements: [{ position: "sidebar", unitId: "12345", width: 300, height: 250 }] },
  ad_manager: { service: "ad_manager", enabled: true, networkCode: "900", placements: [{ position: "article_end", unitId: "3", width: 300, height: 250 }] }
};

function fixtureProvider(challenges: Map<GoogleService, string>) {
  const network = "networks/900";
  const fixtures: Record<string, unknown> = {
    "www.googleapis.com/webmasters/v3/sites": { siteEntry: [{ siteUrl: `${site}/`, permissionLevel: "siteOwner" }] },
    "analyticsadmin.googleapis.com/v1beta/accountSummaries": { accountSummaries: [{ account: "accounts/71", displayName: "Test Account", propertySummaries: [{ property: "properties/72", displayName: "Public Blog" }] }] },
    "analyticsadmin.googleapis.com/v1beta/properties/72/dataStreams": { dataStreams: [{ name: "properties/72/dataStreams/73", type: "WEB_DATA_STREAM", displayName: "Web", webStreamData: { measurementId, defaultUri: site } }] },
    "adsense.googleapis.com/v2/accounts": { accounts: [{ name: `accounts/${accountId}`, displayName: "Ads Test" }] },
    [`adsense.googleapis.com/v2/accounts/${accountId}/sites`]: { sites: [{ domain: "content.example.com", state: "READY", autoAdsEnabled: false }] },
    "admanager.googleapis.com/v1/networks": { networks: [{ name: network, displayName: "Test Inventory" }] },
    [`admanager.googleapis.com/v1/${network}/adUnits`]: { adUnits: [
      { name: `${network}/adUnits/3`, parentAdUnit: `${network}/adUnits/2`, parentPath: [{ adUnit: `${network}/adUnits/1`, adUnitCode: "root" }, { adUnit: `${network}/adUnits/2`, adUnitCode: "editorial" }],
        displayName: "Articles", status: "ACTIVE", adUnitCode: "end", adUnitSizes: [{ size: { width: 300, height: 250 }, environmentType: "BROWSER" }] }
    ] }
  };
  const state = { rejectAnalytics: false, rotated: false, refreshes: 0, revocations: 0 };
  const send: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.protocol, "https:");
    assert.equal(init?.redirect, "error");
    if (url.host === "oauth2.googleapis.com") {
      const body = init?.body as URLSearchParams;
      if (url.pathname === "/revoke") {
        assert.match(body.get("token") ?? "", /^fixture-refresh-/);
        state.revocations++;
        return Response.json({});
      }
      assert.equal(body.get("client_secret"), oauthSecret);
      const token = { access_token: "fixture-access-token", expires_in: 3600, token_type: "Bearer" };
      if (body.get("grant_type") === "authorization_code") {
        const service = body.get("code") as GoogleService;
        assert.equal(createHash("sha256").update(body.get("code_verifier")!).digest("base64url"), challenges.get(service));
        return Response.json({ ...token, refresh_token: `fixture-refresh-${service}`, scope: `openid email https://www.googleapis.com/auth/${scopes[service]}` });
      }
      assert.equal(body.get("grant_type"), "refresh_token");
      state.refreshes++;
      const refresh = body.get("refresh_token");
      if (state.rejectAnalytics && refresh === "fixture-refresh-ga4-rotated") return Response.json({ error: "invalid_grant" }, { status: 400 });
      if (!state.rotated && refresh === "fixture-refresh-ga4") {
        state.rotated = true;
        return Response.json({ ...token, refresh_token: "fixture-refresh-ga4-rotated" });
      }
      assert.match(refresh ?? "", /^fixture-refresh-/);
      return Response.json(token);
    }
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer fixture-access-token");
    if (url.host === "openidconnect.googleapis.com") return Response.json({ sub: accounts.subject, email: accounts.email, email_verified: true });
    const fixture = fixtures[url.host + url.pathname];
    assert.ok(fixture, `Missing fixture for ${url.host}${url.pathname}`);
    return Response.json(fixture);
  };
  return { client: new GoogleClient(send), state };
}

test("Google OAuth flows, reCAPTCHA form enforcement, and database backup recovery", { skip: !postgresBin }, async () => {
  const manager = new Client({ connectionString: dbUrl("postgres"), connectionTimeoutMillis: 5000 });
  const created: string[] = [];
  await manager.connect();
  try {
    for (const name of [sourceDb, restoredDb]) {
      assert.match(name, /^cf_google_(test|restore)_[a-f0-9]{12}$/);
      await manager.query(`CREATE DATABASE "${name}"`);
      created.push(name);
    }
    const { pool } = await import("../src/db/pool.js");
    const { runMigrations } = await import("../src/db/migrate.js");
    const { buildApp } = await import("../src/app.js");
    const { signAccessToken } = await import("../src/utils/crypto.js");
    const { Recaptcha } = await import("../src/google/recaptcha.js");
    const challenges = new Map<GoogleService, string>();
    const google = fixtureProvider(challenges);
    const captchaSiteKey = "fixture-score-based-website-key";
    const classicSecret = "fixture-classic-secret-key";
    const verifiedTokens = new Set<string>();
    const captcha = new Recaptcha(async (input, init) => {
      if (String(input) === "https://www.google.com/recaptcha/api/siteverify") {
        const params = new URLSearchParams(String(init?.body));
        assert.equal(params.get("secret"), classicSecret);
        const token = params.get("response") ?? "";
        return Response.json({ success: token !== "invalid-classic", hostname: token === "invalid-host" ? "other.example.com" : "content.example.com",
          challenge_ts: new Date(Date.now() - (token === "expired-classic" ? 180000 : 1000)).toISOString(), action: "signup", score: 0.9 });
      }
      assert.equal(String(input), "https://recaptchaenterprise.googleapis.com/v1/projects/contentflow-test/assessments");
      assert.equal(new Headers(init?.headers).get("x-goog-api-key"), recaptchaKey);
      const { event } = JSON.parse(String(init?.body));
      assert.equal(event.siteKey, captchaSiteKey);
      if (event.token === "api-unavailable") return Response.json({}, { status: 503 });
      const valid = !verifiedTokens.has(event.token);
      verifiedTokens.add(event.token);
      return Response.json({
        tokenProperties: {
          valid,
          hostname: event.token === "wrong-site" ? "other.example.com" : "content.example.com",
          action: event.token === "wrong-action" ? "contact" : event.expectedAction
        },
        riskAnalysis: { score: event.token === "low-score" ? 0.1 : 0.9 }
      });
    });
    const app = await buildApp(google.client, captcha);
    try {
      await runMigrations();
      await runMigrations();
      assert.equal((await pool.query("SELECT name FROM schema_migrations WHERE name LIKE '%google%'")).rowCount, 5);
      await pool.query("INSERT INTO users(name,email,password_hash,role) VALUES ('Test Admin',$1,'fixture','admin'),('Test Editor','editor@example.com','fixture','editor')", [accounts.email]);
      const admin = await signAccessToken({ sub: "1", email: accounts.email, role: "admin", name: "Test Admin" });
      const editor = await signAccessToken({ sub: "2", email: "editor@example.com", role: "editor", name: "Test Editor" });
      const cookie = `cf_access_token=${admin}`;
      const header = { cookie, origin: "http://localhost:3000" };
      const routes = "/api/admin/google";
      const overview = () => app.inject({ method: "GET", url: `${routes}/integrations`, headers: header });
      const publicConfig = () => app.inject({ method: "GET", url: "/api/google/site-config" });

      assert.equal((await app.inject({ method: "GET", url: `${routes}/integrations` })).statusCode, 401);
      assert.equal((await app.inject({ method: "GET", url: `${routes}/integrations`, headers: { cookie: `cf_access_token=${editor}` } })).statusCode, 403);
      await pool.query("UPDATE users SET status='inactive' WHERE id=1");
      assert.equal((await overview()).statusCode, 401);
      await pool.query("UPDATE users SET status='active' WHERE id=1");
      assert.equal((await app.inject({ method: "POST", url: `${routes}/ga4/connect`, headers: { cookie, "sec-fetch-site": "cross-site" } })).statusCode, 403);

      const captchaApi = `${routes}/recaptcha`;
      const captchaConfig = () => app.inject({ method: "GET", url: "/api/google/recaptcha/site-config" });
      const captchaSettings = { enabled: true, siteKey: captchaSiteKey, forms: ["contact", "comment", "newsletter"], minimumScore: 0.5 };
      assert.equal((await captchaConfig()).json().config, null);
      assert.equal((await app.inject({ method: "PUT", url: captchaApi, payload: captchaSettings })).statusCode, 401);
      const protect = await app.inject({ method: "PUT", url: captchaApi, headers: header, payload: captchaSettings });
      assert.equal(protect.statusCode, 200, protect.body);
      assert.deepEqual((await app.inject({ method: "GET", url: captchaApi, headers: header })).json().settings, { ...captchaSettings, version: "enterprise", failureAction: "retry", developmentOnly: false });
      const publicCaptcha = await captchaConfig();
      assert.equal(publicCaptcha.headers["cache-control"], "no-store");
      assert.deepEqual(publicCaptcha.json().config, { siteKey: captchaSiteKey, forms: captchaSettings.forms, version: "enterprise", available: true });
      assert.equal(publicCaptcha.body.includes(recaptchaKey), false);

      await pool.query("INSERT INTO posts (title,slug,status) VALUES ('Fixture post','fixture-post','published')");
      const forms = [
        { name: "contact", path: "/api/contact", payload: { name: "Fixture User", email: "form@example.com", subject: "Test", message: "Fixture message" }, checks: [["low-score", 403]] },
        { name: "comment", path: "/api/comments", payload: { post_id: 1, author_name: "Fixture User", author_email: "form@example.com", content: "Fixture comment" }, checks: [["wrong-action", 403]] },
        { name: "newsletter", path: "/api/newsletter/subscribe", payload: { email: "form@example.com" }, checks: [["wrong-site", 403], ["api-unavailable", 503]] }
      ] as const;
      for (const form of forms) {
        const submit = (captchaToken?: string) => app.inject({ method: "POST", url: form.path, payload: { ...form.payload, captchaToken } });
        assert.equal((await submit()).statusCode, 400);
        for (const [token, code] of form.checks) assert.equal((await submit(token)).statusCode, code);
        assert.equal((await submit(`verified-${form.name}`)).statusCode, 201);
        assert.equal((await submit(`verified-${form.name}`)).statusCode, 403);
      }

      const classic = { ...captchaSettings, version: "v2_checkbox", forms: ["login", "signup"] };
      const saveCaptcha = (payload: object) => app.inject({ method: "PUT", url: captchaApi, headers: header, payload });
      assert.equal((await saveCaptcha(classic)).statusCode, 422);
      assert.equal((await saveCaptcha({ ...classic, developmentOnly: true, secret: classicSecret })).statusCode, 422);
      const classicSaved = await saveCaptcha({ ...classic, secret: classicSecret });
      assert.equal(classicSaved.statusCode, 200, classicSaved.body);
      assert.equal(classicSaved.json().secretConfigured, true);
      assert.equal(classicSaved.body.includes(classicSecret), false);
      assert.equal((await captchaConfig()).body.includes(classicSecret), false);
      const encrypted = (await pool.query("SELECT encrypted_secret FROM google_recaptcha_settings")).rows[0].encrypted_secret;
      assert.ok(encrypted);
      assert.equal(encrypted.includes(classicSecret), false);
      assert.equal((await saveCaptcha(classic)).statusCode, 200);
      assert.equal((await pool.query("SELECT encrypted_secret FROM google_recaptcha_settings")).rows[0].encrypted_secret, encrypted);
      const signupPayload = { name: "Fixture Signup", email: "signup@example.com", password: "Fixture-Signup-2026!" };
      const signup = (captchaToken?: string) => app.inject({ method: "POST", url: "/api/auth/register", payload: { ...signupPayload, captchaToken } });
      assert.equal((await signup()).statusCode, 400);
      assert.equal((await signup("expired-classic")).statusCode, 403);
      assert.equal((await signup("invalid-host")).statusCode, 403);
      assert.equal((await signup("invalid-classic")).statusCode, 403);
      assert.equal((await signup("valid-classic")).statusCode, 201);
      const passwordSignup = (password:string, allowMediumPassword:boolean, remoteAddress:string) => app.inject({
        method:"POST", url:"/api/auth/register", remoteAddress,
        payload:{name:"Password Fixture",email:"medium-signup@example.com",password,allowMediumPassword,captchaToken:"valid-classic"}
      });
      assert.equal((await passwordSignup("Password123!",true,"192.0.2.31")).statusCode,400);
      assert.equal((await passwordSignup("MossLake29",false,"192.0.2.32")).statusCode,400);
      assert.equal((await passwordSignup("MossLake29",true,"192.0.2.33")).statusCode,201);
      const login = (captchaToken?: string) => app.inject({ method: "POST", url: "/api/auth/login", payload: { email: signupPayload.email, password: signupPayload.password, captchaToken } });
      assert.equal((await login()).statusCode, 400);
      assert.equal((await login("valid-login")).statusCode, 200);
      assert.equal((await saveCaptcha({ ...classic, version: "v3", secret: classicSecret })).statusCode, 200);
      assert.equal((await login("wrong-v3-action")).statusCode, 403);
      assert.equal((await saveCaptcha(captchaSettings)).statusCode, 200);

      const { defaultWebsiteSettings } = await import("../src/google/website-contracts.js");
      const saveWebsite = (service: GoogleService, payload: object) => app.inject({
        method: "PUT", url: routes + "/" + service + "/settings", headers: header,
        payload: { ...defaultWebsiteSettings(service), enabled: true, ...payload }
      });
      assert.equal((await saveWebsite("ga4", { measurementId: "broken" })).statusCode, 400);
      assert.equal((await saveWebsite("search_console", { propertyUrl: "https://other.example.com/", token: "fixture-meta" })).statusCode, 422);
      const manualSettings: Record<GoogleService, object> = {
        search_console: { propertyUrl: "https://content.example.com/", token: "fixture-meta" },
        ga4: { measurementId, useGtm: true, gtmId: "GTM-ABCD123", outbound: true, downloads: true },
        adsense: { publisherId, autoAds: true, manageAdsTxt: true, existingAdsTxt: "example.com, old-account, RESELLER" },
        ad_manager: { networkCode: "900", singleRequest: true, placements: [{ id: "slot-one", name: "Inline", enabled: true,
          position: "article_inline", paragraph: 1, pages: ["/blog/fixture-post"], device: "both", path: "/editorial/inline",
          containerId: "google-ad-fixture", desktop: [], tablet: [], mobile: [] }] }
      };
      for (const [service, values] of Object.entries(manualSettings)) {
        const configured = await saveWebsite(service as GoogleService, values);
        assert.equal(configured.statusCode, 200, configured.body);
      }
      const manual = (await publicConfig()).json();
      assert.equal(manual.searchConsoleVerification, "fixture-meta");
      assert.equal(manual.analytics.gtmId, "GTM-ABCD123");
      assert.equal(manual.adsense.publisherId, publisherId);
      assert.equal(manual.adManager.singleRequest, true);
      assert.equal(manual.placements[0].path, "/900/editorial/inline");
      const adsTxt = await app.inject("/api/google/ads.txt");
      assert.ok(adsTxt.body.includes("example.com, old-account, RESELLER"));
      assert.ok(adsTxt.body.includes("google.com, " + publisherId.slice(3) + ", DIRECT"));
      assert.equal((await saveWebsite("adsense", { ...manualSettings.adsense, enabled: false, autoAds: false })).statusCode, 200);
      assert.equal((await publicConfig()).json().adsense, null);
      assert.equal((await app.inject("/api/google/ads.txt")).body, adsTxt.body);
      const { homepageAdPositions } = await import("../src/google/homepage-ad-slots.js");
      const homepageAds = homepageAdPositions.map((position, index) => ({
        id: position, name: position, enabled: index !== 1, position, slot: String(1000 + index),
        width: 200, height: 100, pages: [], device: "both"
      }));
      assert.equal((await saveWebsite("adsense", { publisherId, placements: homepageAds })).statusCode, 200);
      const publishedAds = (await publicConfig()).json().placements.filter((ad: { provider: string }) => ad.provider === "adsense");
      assert.deepEqual(publishedAds.map((ad: { position: string }) => ad.position), homepageAdPositions.filter((_, index) => index !== 1));
      assert.deepEqual(publishedAds[0].pages, ["/"]);
      assert.equal(publishedAds[0].width, 728);
      assert.equal(publishedAds.find((ad: { position: string }) => ad.position === "home_sidebar_top").device, "desktop");
      assert.equal((await saveWebsite("adsense", { publisherId, placements: [...homepageAds, { ...homepageAds[0], id: "duplicate-home-position" }] })).statusCode, 400);
      assert.equal((await saveWebsite("search_console", { ...manualSettings.search_console, method: "dns" })).statusCode, 200);
      assert.equal((await publicConfig()).json().searchConsoleVerification, null);
      for (const service of Object.keys(manualSettings) as GoogleService[]) {
        assert.equal((await saveWebsite(service, { ...manualSettings[service], enabled: false })).statusCode, 200);
        const remove = await app.inject({ method: "DELETE", url: routes + "/" + service + "/website-settings", headers: header });
        assert.equal(remove.statusCode, 200);
      }
      assert.deepEqual((await publicConfig()).json(), { searchConsoleVerification: null, analytics: null, adsense: null, placements: [] });

      for (const service of Object.keys(scopes) as GoogleService[]) {
        const connect = await app.inject({ method: "POST", url: `${routes}/${service}/connect`, headers: header });
        assert.equal(connect.statusCode, 200, connect.body);
        assert.deepEqual(connect.json(), { continueTo: `${routes}/oauth/authorize` });
        const stateCookie = connect.cookies.find(({ name }) => name === "cf_google_oauth")!;
        assert.ok(stateCookie.httpOnly);
        assert.equal(stateCookie.maxAge, 600);
        assert.equal(stateCookie.path, `${routes}/oauth`);
        const oauthHeaders = { cookie: `${cookie}; cf_google_oauth=${stateCookie.value}` };
        const authorize = await app.inject({ method: "GET", url: connect.json().continueTo, headers: oauthHeaders });
        assert.equal(authorize.statusCode, 303);
        const target = new URL(authorize.headers.location!);
        assert.equal(target.hostname, "accounts.google.com");
        assert.equal(target.searchParams.get("code_challenge_method"), "S256");
        assert.equal(target.searchParams.get("access_type"), "offline");
        assert.ok(target.searchParams.get("scope")?.includes(scopes[service]));
        assert.equal(target.searchParams.has("client_secret"), false);
        challenges.set(service, target.searchParams.get("code_challenge")!);
        const callback = (state: string) => app.inject({ method: "GET", url: `${routes}/oauth/callback?state=${state}&code=${service}`, headers: oauthHeaders });
        assert.match(String((await callback("0".repeat(43))).headers.location), /google=expired/);
        assert.match(String((await callback(stateCookie.value)).headers.location), /google=connected/);
        assert.match(String((await callback(stateCookie.value)).headers.location), /google=expired/);

        const save = await app.inject({ method: "PUT", url: `${routes}/${service}/settings`, headers: header, payload: settings[service] });
        assert.equal(save.statusCode, 200, save.body);
        const sync = await app.inject({ method: "POST", url: `${routes}/${service}/sync`, headers: header });
        assert.equal(sync.statusCode, 200, sync.body);
      }

      const status = await overview();
      assert.equal(status.statusCode, 200, status.body);
      const items = status.json<{ items: GoogleIntegrationSummary[] }>().items;
      for (const item of items) {
        assert.deepEqual(item.settings, settings[item.service]);
        assert.ok(item.connection?.lastTokenRefreshAt && item.lastVerifiedAt && item.lastSyncAt);
      }
      const published = await publicConfig();
      assert.equal(published.headers["cache-control"], "no-store");
      const data = published.json();
      assert.equal(data.searchConsoleVerification, "fixture-site-verification");
      assert.equal(data.analytics.measurementId, measurementId);
      assert.equal(data.adsense.publisherId, publisherId);
      assert.deepEqual(data.placements.find(({ provider }: { provider: string }) => provider === "ad_manager"), {
        provider: "ad_manager", position: "article_end", path: "/900/editorial/end", width: 300, height: 250
      });
      for (const body of [status.body, published.body]) {
        assert.doesNotMatch(body, /fixture-(access|refresh)|encrypted_refresh_token/);
        assert.equal(body.includes(oauthSecret), false);
      }
      assert.doesNotMatch(published.body, /admin@example\.com|grantedScopes|googleAccountId/);

      const tokenRow = (await pool.query("SELECT encrypted_refresh_token, google_account_id FROM google_oauth_connections WHERE service='ga4'")).rows[0];
      assert.match(tokenRow.encrypted_refresh_token, /^v1\./);
      assert.equal(openGoogleToken(tokenRow.encrypted_refresh_token, "ga4", tokenRow.google_account_id), "fixture-refresh-ga4-rotated");
      assert.equal((await pool.query("SELECT COUNT(*)::int AS count FROM google_integration_logs")).rows[0].count >= 8, true);
      await assert.rejects(pool.query("UPDATE google_integration_settings SET connection_id=-1 WHERE service='ga4'"), { code: "23503" });
      await assert.rejects(pool.query("UPDATE google_oauth_connections SET encrypted_refresh_token=NULL WHERE service='ga4'"), { code: "23514" });

      const backupDir = mkdtempSync(join(tmpdir(), "contentflow-google-test-"));
      const backup = join(backupDir, "fixture.dump");
      const pg = {
        ...process.env,
        PGHOST: postgres.hostname, PGPORT: postgres.port || "5432",
        PGUSER: decodeURIComponent(postgres.username), PGPASSWORD: decodeURIComponent(postgres.password)
      };
      const run = (tool: string, args: string[]) => {
        const exe = tool + (process.platform === "win32" ? ".exe" : "");
        const result = spawnSync(join(postgresBin!, exe), args, { env: pg, stdio: "ignore", timeout: 30000 });
        assert.equal(result.status, 0, `${tool} failed (${result.error?.name ?? result.status})`);
      };
      try {
        run("pg_dump", ["-Fc", "-f", backup, "-d", sourceDb]);
        assert.equal(readFileSync(backup).includes(Buffer.from("fixture-refresh-ga4-rotated")), false);
        run("pg_restore", ["--exit-on-error", "-d", restoredDb, backup]);
        const restored = new Client({ connectionString: dbUrl(restoredDb), connectionTimeoutMillis: 5000 });
        await restored.connect();
        try {
          assert.deepEqual((await restored.query("SELECT service, preferences FROM google_integration_settings ORDER BY service")).rows,
            (await pool.query("SELECT service, preferences FROM google_integration_settings ORDER BY service")).rows);
          assert.deepEqual((await restored.query("SELECT enabled, site_key, forms FROM google_recaptcha_settings")).rows,
            (await pool.query("SELECT enabled, site_key, forms FROM google_recaptcha_settings")).rows);
          const row = (await restored.query("SELECT encrypted_refresh_token, google_account_id FROM google_oauth_connections WHERE service='ga4'")).rows[0];
          assert.deepEqual(row, tokenRow);
          assert.equal(openGoogleToken(row.encrypted_refresh_token, "ga4", row.google_account_id), "fixture-refresh-ga4-rotated");
          const [, nonce, tag, cipher] = row.encrypted_refresh_token.split(".");
          const decipher = createDecipheriv("aes-256-gcm", randomBytes(32), Buffer.from(nonce, "base64url"));
          decipher.setAAD(Buffer.from(`google:refresh:v1:ga4:${row.google_account_id}`));
          decipher.setAuthTag(Buffer.from(tag, "base64url"));
          decipher.update(Buffer.from(cipher, "base64url"));
          assert.throws(() => decipher.final());
          await assert.rejects(restored.query("UPDATE google_integration_settings SET connection_id=-1 WHERE service='ga4'"), { code: "23503" });
        } finally {
          await restored.end();
        }
      } finally {
        try { unlinkSync(backup); } catch (error) {
          if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
        }
        rmdirSync(backupDir);
      }

      let revoked: LightMyRequestResponse = await app.inject({ method: "POST", url: `${routes}/search_console/disconnect`, headers: header });
      assert.equal(revoked.statusCode, 200);
      assert.equal(google.state.revocations, 0);
      assert.equal((await publicConfig()).json().searchConsoleVerification, null);
      revoked = await app.inject({ method: "POST", url: `${routes}/search_console/resources`, headers: header });
      assert.equal(revoked.statusCode, 409);
      google.state.rejectAnalytics = true;
      revoked = await app.inject({ method: "POST", url: `${routes}/ga4/sync`, headers: header });
      assert.equal(revoked.statusCode, 409);
      assert.equal(revoked.json().code, "invalid_grant");
      assert.equal((await publicConfig()).json().analytics, null);
      assert.equal((await pool.query("SELECT encrypted_refresh_token FROM google_oauth_connections WHERE service='ga4'")).rows[0].encrypted_refresh_token, null);
      for (const service of ["ad_manager", "adsense"]) {
        assert.equal((await app.inject({ method: "POST", url: `${routes}/${service}/disconnect`, headers: header })).statusCode, 200);
      }
      assert.equal(google.state.revocations, 1);
      assert.equal((await pool.query("SELECT * FROM google_oauth_connections WHERE encrypted_refresh_token IS NOT NULL")).rowCount, 0);
      assert.deepEqual((await publicConfig()).json().placements, []);
      const disabledCaptcha = await app.inject({ method: "PUT", url: captchaApi, headers: header, payload: { ...captchaSettings, enabled: false } });
      assert.equal(disabledCaptcha.statusCode, 200);
      assert.equal((await captchaConfig()).json().config, null);
      assert.equal((await app.inject({ method: "POST", url: forms[0].path, payload: forms[0].payload })).statusCode, 201);
    } finally {
      await app.close();
      await pool.end();
    }
  } finally {
    try {
      for (const name of created.reverse()) await manager.query(`DROP DATABASE "${name}"`);
    } finally {
      await manager.end();
    }
  }
});
