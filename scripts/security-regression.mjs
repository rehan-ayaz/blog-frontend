import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";

const root = fileURLToPath(new URL("../", import.meta.url));
// Run against synthetic credentials, never inherit the deployed database or OAuth settings.
// Explicitly suppress dotenv loading in test processes, not in the running application.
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
if (process.env.CONTENTFLOW_TEST_REDIS_PORT) {
  const port = Number(process.env.CONTENTFLOW_TEST_REDIS_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Use a valid loopback Redis fixture port.");
  env.CONTENTFLOW_TEST_REDIS_PORT = String(port);
}
if (process.env.CONTENTFLOW_TEST_AUTH_DB === "1") env.CONTENTFLOW_TEST_AUTH_DB = "1";
const dotenv = pathToFileURL(resolve(root, "backend/node_modules/dotenv/package.json")).href;
const prelude = "import {createRequire} from 'node:module'; const require=createRequire(" + JSON.stringify(dotenv) + "); require('dotenv').config=()=>({parsed:{}});";
const loader = pathToFileURL(resolve(root, "backend/node_modules/tsx/dist/loader.mjs")).href;
const requested = process.argv.slice(2);
const all = requested.length === 1 && requested[0] === "--all";
const files = all ? ["backend/tests", "tests"].flatMap(dir => readdirSync(resolve(root, dir)).filter(name => /^[a-z0-9-]+\.test\.ts$/i.test(name)).sort().map(name => dir + "/" + name)) : requested.length ? requested : [
  "backend/tests/security.test.ts", "backend/tests/auth-refresh.test.ts",
  "backend/tests/audit-records.test.ts", "backend/tests/code-manager.test.ts",
  "backend/tests/auth-rate-limits.test.ts", "backend/tests/security-coverage.test.ts",
  "backend/tests/security-device.test.ts", "backend/tests/security-audit-enrichment.test.ts",
  "backend/tests/neon-deployment-config.test.ts", "backend/tests/redis-cache-and-limiter.test.ts",
  "tests/admin-api-routing.test.ts", "tests/code-manager-targeting.test.ts",
  "tests/admin-content-security-policy.test.ts", "tests/public-api-origin.test.ts", "tests/security-activity-display.test.ts"
];
if (files.some(file => !/^(?:backend\/)?tests\/[a-z0-9-]+\.test\.ts$/i.test(file))) {
  throw new Error("Only explicit repository test files can be selected.");
}
// These specific existing integration tests create and clean their own uniquely
// named disposable database. Never hand the live or application database to
// an arbitrary test.
if (process.env.CONTENTFLOW_TEST_LOCAL_FIXTURES === "1") {
  const permitted = new Set(["backend/tests/database-media.test.ts", "backend/tests/database-optimizer.test.ts", "backend/tests/page-revisions.test.ts", "backend/tests/seo-sitemap-policy.test.ts", "backend/tests/scalability.test.ts", "backend/tests/newsletter-campaigns.test.ts", "backend/tests/backup.test.ts"]);
  if (!requested.length || files.some(file => !permitted.has(file))) throw new Error("Explicit disposable PostgreSQL fixture tests required.");
  const require = createRequire(dotenv);
  const local = new URL(require("dotenv").parse(readFileSync(resolve(root,"backend/.env"))).DATABASE_URL);
  if (!["localhost","127.0.0.1","[::1]"].includes(local.hostname) || !["postgresql:","postgres:"].includes(local.protocol)) throw new Error("Only a local PostgreSQL service can run this fixture.");
  local.pathname="/postgres";
  env.DATABASE_URL=local.href;
  env.CONTENTFLOW_TEST_LOCAL_FIXTURES="1";
}
// Additional opt-in lab tests use generated databases or unique isolated cache keys.
if (process.env.CONTENTFLOW_TEST_API_FIXTURE === "1") {
  if (files.length !== 1 || files[0] !== "backend/tests/cms-api-management.test.ts") throw new Error("Select only the disposable API fixture.");
  const require = createRequire(dotenv);
  const local = new URL(require("dotenv").parse(readFileSync(resolve(root,"backend/.env"))).DATABASE_URL);
  if (!["localhost","127.0.0.1"].includes(local.hostname) || local.port !== "5433" || !["postgresql:","postgres:"].includes(local.protocol)) throw new Error("API fixture requires loopback PostgreSQL.");
  local.pathname="/contentflow_qa_"+new Date().toISOString().replace(/\D/g,"").slice(0,14);
  env.CMS_API_TEST_DATABASE_URL=local.href;
}
if (process.env.GOOGLE_TEST_POSTGRES_BIN) {
  if (files.length !== 1 || files[0] !== "backend/tests/google.test.ts") throw new Error("Select only the disposable Google fixture.");
  env.GOOGLE_TEST_POSTGRES_BIN=process.env.GOOGLE_TEST_POSTGRES_BIN;
}
if (process.env.CONTENTFLOW_VITALS_TEST_D_DIR) {
  if (files.length !== 1 || files[0] !== "tests/web-vitals-storage.test.ts") throw new Error("Select only the disposable vitals fixture.");
  env.CONTENTFLOW_VITALS_TEST_D_DIR=process.env.CONTENTFLOW_VITALS_TEST_D_DIR;
}
const result = spawnSync(process.execPath, [
  "--import", "data:text/javascript," + encodeURIComponent(prelude),
  "--import", loader, "--test", "--test-concurrency=1", ...files
], { cwd: root, env, stdio: "inherit", timeout: all ? 600_000 : 240_000 });
if (result.error) console.error("Security regression runner failed:", result.error.message);
process.exitCode = result.status ?? 1;
