import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
const backend = resolve(root, "backend");
const requireBackend = createRequire(resolve(backend, "package.json"));
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

if (process.argv[2] !== "--serve") {
  const port = Number(process.argv[2] || 4001);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("Use a localhost API port between 1024 and 65535");
  }
  const child = spawn(process.execPath,
    ["--import", pathToFileURL(resolve(backend, "node_modules", "tsx", "dist", "loader.mjs")).href, fileURLToPath(import.meta.url), "--serve"],
    { cwd: backend, stdio: "inherit", env: { ...process.env, PORT: String(port) } });
  child.once("error", () => { process.exitCode = 1; });
  child.once("exit", (code) => { process.exitCode = code ?? 1; });
} else {
  requireBackend("dotenv").config({ path: resolve(backend, ".env"), quiet: true });
  let database;
  try { database = new URL(process.env.DATABASE_URL ?? ""); }
  catch { throw new Error("The local API launcher requires a valid PostgreSQL URL"); }
  if (!localHosts.has(database.hostname) || !["postgres:", "postgresql:"].includes(database.protocol)) {
    throw new Error("The local API launcher requires a loopback PostgreSQL database");
  }
  delete process.env.CONTENTFLOW_NEON_DATABASE_URL;
  Object.assign(process.env, {
    NODE_ENV: "development",
    CONTENTFLOW_QA_LOCAL_ROOT: root,
    CONTENTFLOW_USE_HOSTED_DATABASE: "false",
    SCHEDULED_PUBLISHING_ENABLED: "false",
    REDIS_URL: "redis://127.0.0.1:6379/14",
    NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3000",
    CORS_ORIGINS: "http://localhost:3000,http://127.0.0.1:3000"
  });
  const { buildApp } = await import("../backend/src/app.ts");
  const app = await buildApp();
  try {
    await app.listen({ host: "127.0.0.1", port: Number(process.env.PORT) });
  } catch (error) {
    await app.close();
    throw error;
  }
  const stop = async () => { await app.close(); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
