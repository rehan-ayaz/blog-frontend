import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";

dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)), quiet: true });
const base = new URL(process.env.DATABASE_URL ?? "postgresql://not-configured.invalid/postgres");
const local = process.env.CONTENTFLOW_TEST_LOCAL_FIXTURES === "1" && ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
const name = "cf_page_revision_test_" + randomUUID().replace(/-/g, "").slice(0, 16);

test("Page revisions are atomic, scoped, authorized and preserve all unrelated settings", { skip: !local }, async (t) => {
  const managerUrl = new URL(base); managerUrl.pathname = "/postgres";
  const manager = new Client({ connectionString: managerUrl.href });
  await manager.connect();
  let created = false;
  try {
    await manager.query('CREATE DATABASE "' + name + '"'); created = true;
    base.pathname = "/" + name;
    Object.assign(process.env, { DATABASE_URL: base.href, CONTENTFLOW_USE_HOSTED_DATABASE: "false", NODE_ENV: "test",
      NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:9", REDIS_URL: "redis://127.0.0.1:1", SCHEDULED_PUBLISHING_ENABLED: "false" });
    const { pool } = await import("../src/db/pool.js");
    const { runMigrations } = await import("../src/db/migrate.js");
    const { adminRoutes } = await import("../src/routes/admin.js");
    const { signAccessToken } = await import("../src/utils/crypto.js");
    const { cache } = await import("../src/cache/redis.js");
    const { default: Fastify } = await import("fastify");
    const { default: cookie } = await import("@fastify/cookie");
    t.mock.method(cache, "bumpVersion", async () => {});
    const app = Fastify();
    await app.register(cookie);
    await app.register(adminRoutes);
    try {
      await runMigrations();
      async function headers(role: string) {
        const email = role+"@test.invalid";
        const { rows: [account] } = await pool.query("INSERT INTO users(name,email,password_hash,role) VALUES ($1,$2,'fixture',$1) RETURNING id", [role,email]);
        return { authorization: "Bearer " + await signAccessToken({ sub: String(account.id), name: role, email, role }) };
      }
      const admin = await headers("admin"), author = await headers("author");
      const payload = { title: "Original", slug: "page-test", content_html: "<p>Original content</p>", meta_title: "Custom SEO", meta_description: "SEO description", template: "landing", status: "draft" };
      const call = async (method: "GET"|"POST"|"PUT"|"DELETE", url: string, body?: object, expected=200, auth=admin) => {
        const response = await app.inject({ method, url, headers: auth, payload: body });
        assert.equal(response.statusCode, expected, response.body); return response.json();
      };
      const { page } = await call("POST","/api/admin/pages",payload,201);
      const endpoint = "/api/admin/pages/" + page.id;
      assert.deepEqual((await call("GET",endpoint+"/revisions")).items, []);
      await call("PUT",endpoint,{...payload,title:"Edited",content_html:"<p>Edited content</p>"});
      const first = (await call("GET",endpoint+"/revisions")).items;
      assert.equal(first.length,1); assert.equal(first[0].title,"Original");
      await call("PUT",endpoint,{...payload,title:"Edited",content_html:"<p>Edited content</p>",meta_title:"Updated SEO"});
      assert.equal((await call("GET",endpoint+"/revisions")).items.length,1);
      await call("GET",endpoint+"/revisions",undefined,403,author);
      await call("POST",endpoint+"/revisions/"+first[0].id+"/restore",undefined,403,author);
      await call("POST","/api/admin/pages/"+(page.id+99)+"/revisions/"+first[0].id+"/restore",undefined,404);
      await call("POST",endpoint+"/revisions/"+first[0].id+"/restore");
      const restored=(await pool.query("SELECT title,content_html,slug,meta_title,template,status FROM pages WHERE id=$1",[page.id])).rows[0];
      assert.deepEqual(restored,{title:"Original",content_html:"<p>Original content</p>",slug:"page-test",meta_title:"Updated SEO",template:"landing",status:"draft"});
      const history=(await call("GET",endpoint+"/revisions")).items;
      assert.equal(history.length,2); assert.equal(history[0].title,"Edited");
      await call("POST",endpoint+"/revisions/"+first[0].id+"/restore");
      assert.equal((await call("GET",endpoint+"/revisions")).items.length,2);
      await call("DELETE",endpoint);
      assert.equal((await pool.query("SELECT COUNT(*)::int AS count FROM page_revisions")).rows[0].count,0);
    } finally { await app.close(); await pool.end(); await cache.close(); }
  } finally {
    if (created) {
      if (!/^cf_page_revision_test_[a-f0-9]{16}$/.test(name)) throw new Error("Unexpected test database name");
      await manager.query('DROP DATABASE "' + name + '" WITH (FORCE)');
    }
    await manager.end();
  }
});
