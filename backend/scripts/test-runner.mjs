import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";

const backend = fileURLToPath(new URL("../", import.meta.url));
// Unit tests must never inherit deploy credentials, service endpoints or dotenv.
const env = {};
for (const key of ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "COMSPEC", "PATHEXT"]) {
  if (process.env[key] !== undefined) env[key] = process.env[key];
}
Object.assign(env, {
  NODE_ENV: "test", DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:1/security_fixture",
  CONTENTFLOW_USE_HOSTED_DATABASE: "false", REDIS_URL: "redis://127.0.0.1:1",
  NEXT_PUBLIC_SITE_URL: "http://localhost:3000", CORS_ORIGINS: "http://localhost:3000",
  GOOGLE_SEARCH_CONSOLE_API_ENABLED: "false", GA4_API_ENABLED: "false",
  GOOGLE_ADSENSE_API_ENABLED: "false", GOOGLE_AD_MANAGER_API_ENABLED: "false",
  GOOGLE_RECAPTCHA_API_ENABLED: "false", SCHEDULED_PUBLISHING_ENABLED: "false",
  GOOGLE_REDIRECT_URI: "", JWT_ACCESS_SECRET: "fixture-only-access-security-check",
  JWT_REFRESH_SECRET: "fixture-only-refresh-security-check", COOKIE_SECRET: "fixture-only-cookie-security-check",
  ENCRYPTION_KEY: "a".repeat(64), TOKEN_ENCRYPTION_KEY: "b".repeat(64),
  REVALIDATE_SECRET: "fixture-only-revalidate-security-check", SESSION_SECRET: "fixture-only-session-security-check-1234567890",
  GOMAXPROCS: "2"
});
const fixtures = readdirSync(resolve(backend, "tests")).filter(name => /^[a-z0-9-]+\.test\.ts$/i.test(name)).sort().map(name => "tests/" + name);
const requested = process.argv.slice(2);
const files = requested.length ? requested : fixtures;
if (!files.length || files.some(file => !fixtures.includes(file))) throw new Error("Select existing backend tests as tests/name.test.ts.");
const only = file => requested.length === 1 && requested[0] === file;
const dotenv = pathToFileURL(resolve(backend, "node_modules/dotenv/package.json")).href;
const prelude = "import {createRequire} from 'node:module'; const require=createRequire(" + JSON.stringify(dotenv) + "); require('dotenv').config=()=>({parsed:{}});";
const loader = pathToFileURL(resolve(backend, "node_modules/tsx/dist/loader.mjs")).href;

// Real fixtures remain opt-in and must select the appropriate known test file.
if ((only("tests/redis-cache-and-limiter.test.ts") || only("tests/vitals-redis.test.ts")) && process.env.CONTENTFLOW_TEST_REDIS_PORT) {
  const port = Number(process.env.CONTENTFLOW_TEST_REDIS_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Use a valid loopback Redis fixture port.");
  env.CONTENTFLOW_TEST_REDIS_PORT = String(port);
}
if (only("tests/auth-refresh.test.ts") && process.env.CONTENTFLOW_TEST_AUTH_DB === "1") env.CONTENTFLOW_TEST_AUTH_DB = "1";
if (only("tests/google.test.ts") && process.env.GOOGLE_TEST_POSTGRES_BIN) env.GOOGLE_TEST_POSTGRES_BIN = process.env.GOOGLE_TEST_POSTGRES_BIN;
if (only("tests/cms-api-management.test.ts") && process.env.CMS_API_TEST_DATABASE_URL) env.CMS_API_TEST_DATABASE_URL = process.env.CMS_API_TEST_DATABASE_URL;
if (only("tests/site-email-outbox.test.ts") && process.env.CONTENTFLOW_PGLITE_TEST_MODULE) env.CONTENTFLOW_PGLITE_TEST_MODULE = process.env.CONTENTFLOW_PGLITE_TEST_MODULE;
if (process.env.CONTENTFLOW_TEST_LOCAL_FIXTURES === "1") {
  const permitted = new Set(["tests/backup.test.ts", "tests/database-media.test.ts", "tests/cloudinary-postgres.test.ts", "tests/database-optimizer.test.ts", "tests/page-revisions.test.ts", "tests/seo-sitemap-policy.test.ts", "tests/newsletter-campaigns.test.ts", "tests/scalability.test.ts"]);
  if (!requested.length || files.some(file => !permitted.has(file))) throw new Error("Explicit disposable PostgreSQL fixture tests required.");
  const require = createRequire(dotenv);
  const local = new URL(require("dotenv").parse(readFileSync(resolve(backend, ".env"))).DATABASE_URL);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(local.hostname) || !["postgresql:", "postgres:"].includes(local.protocol)) throw new Error("Only a local PostgreSQL service can run this fixture.");
  local.pathname = "/postgres";
  env.DATABASE_URL = local.href;
  env.CONTENTFLOW_TEST_LOCAL_FIXTURES = "1";
}

const result = spawnSync(process.execPath, [
  "--import", "data:text/javascript," + encodeURIComponent(prelude),
  "--import", loader, "--test", "--test-concurrency=1", ...files
], { cwd: backend, env, stdio: "inherit", timeout: requested.length ? 240_000 : 600_000 });
if (result.error) console.error("Backend test runner failed:", result.error.message);
process.exitCode = result.status ?? 1;
