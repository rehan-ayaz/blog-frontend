import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { env } from "../config/env.js";
import { pool } from "./pool.js";

async function ensureDatabaseExists(): Promise<void> {
  const url = new URL(env.DATABASE_URL);
  const targetDb = url.pathname.replace(/^\//, "");
  const adminUrl = new URL(env.DATABASE_URL);
  adminUrl.pathname = "/postgres";

  const client = new Client({ connectionString: adminUrl.toString() });
  try {
    await client.connect();
    const res = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [targetDb]);
    if (res.rowCount === 0) {
      await client.query(`CREATE DATABASE "${targetDb.replace(/"/g, "")}"`);
      console.log(`Created database "${targetDb}"`);
    }
  } finally {
    await client.end();
  }
}

export async function runMigrations(): Promise<void> {
  const source = fileURLToPath(new URL("../../src/db/", import.meta.url));
  try {
    await pool.query("SELECT 1");
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "3D000") throw error;
    await ensureDatabaseExists();
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(641082472)");
    await client.query(fs.readFileSync(path.join(source, "schema.sql"), "utf8"));
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
    const directory = path.join(source, "migrations");
    for (const file of fs.readdirSync(directory).filter((name) => /^\d+_[a-z_]+\.sql$/.test(name)).sort()) {
      const applied = await client.query("SELECT 1 FROM schema_migrations WHERE name = $1", [file]);
      if (applied.rowCount) continue;
      await client.query(fs.readFileSync(path.join(directory, file), "utf8"));
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  console.log("Database schema migrated successfully.");
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("migrate.ts")) {
  runMigrations()
    .then(() => process.exit(0))
    .catch((err) => {
      const code = err instanceof Error && "code" in err && typeof err.code === "string" ? ` (${err.code})` : "";
      console.error(`Database migration failed${code}.`);
      process.exit(1);
    });
}
