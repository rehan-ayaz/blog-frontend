import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";

dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)), quiet: true });
const base = new URL(process.env.DATABASE_URL ?? "postgresql://not-configured.invalid/postgres");
const local = process.env.CONTENTFLOW_TEST_LOCAL_FIXTURES === "1" && ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
const testDb = "cf_optimizer_test_" + randomUUID().replace(/-/g, "").slice(0, 16);
const endpoint = "/api/admin/database-optimizer";

test("Database optimizer: actual counts, permissions, retention, safe deletion and maintenance on disposable PostgreSQL", { skip: !local }, async (t) => {
  const managerUrl = new URL(base); managerUrl.pathname = "/postgres";
  const manager = new Client({ connectionString: managerUrl.href });
  await manager.connect();
  let created = false;
  try {
    await manager.query('CREATE DATABASE "' + testDb + '"'); created = true;
    base.pathname = "/" + testDb;
    Object.assign(process.env, { DATABASE_URL: base.href, CONTENTFLOW_USE_HOSTED_DATABASE: "false", NODE_ENV: "test",
      NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:9", REDIS_URL: "redis://127.0.0.1:1", SCHEDULED_PUBLISHING_ENABLED: "false" });
    const { runMigrations } = await import("../src/db/migrate.js");
    const { pool } = await import("../src/db/pool.js");
    const { databaseOptimizerRoutes } = await import("../src/routes/database-optimizer.js");
    const { auditRecordsRoutes } = await import("../src/routes/audit-records.js");
    const { signAccessToken } = await import("../src/utils/crypto.js");
    const { CacheService, cache } = await import("../src/cache/redis.js");
    const { default: Fastify } = await import("fastify");
    const { default: cookie } = await import("@fastify/cookie");
    const app = Fastify();
    const fixtureCache = new CacheService(null, false);
    t.mock.method(cache, "maintainResponseCache", fixtureCache.maintainResponseCache.bind(fixtureCache));
    await app.register(cookie);
    await app.register(databaseOptimizerRoutes);
    await app.register(auditRecordsRoutes);
    try {
      await runMigrations();
      const account = async (role: string) => (await pool.query(
        "INSERT INTO users(name,email,password_hash,role) VALUES ($1,$2,'fixture',$1) RETURNING id", [role, role + "@test.invalid"])).rows[0].id as number;
      const admin = await account("admin"), editor = await account("editor");
      const headersFor = async (id: number, role: string) => ({ authorization: "Bearer " + await signAccessToken({ sub: String(id), name: role, email: role + "@test.invalid", role }) });
      const headers = await headersFor(admin, "admin");
      const call = async (method: "GET"|"POST"|"PUT"|"DELETE", url: string, payload?: object, expected = 200) => {
        const r = await app.inject({ method, url, headers, payload });
        assert.equal(r.statusCode, expected, r.body); return r.json();
      };
      const addPost = async (slug: string, status: string, days = 1) => (await pool.query(
        "INSERT INTO posts(title,slug,status,updated_at) VALUES ($1,$1,$2,now()-make_interval(days=>$3)) RETURNING id", [slug,status,days])).rows[0].id as number;
      const addPage = async (slug: string, status: string, parent: number|null = null) => (await pool.query(
        "INSERT INTO pages(title,slug,status,parent_id) VALUES ($1,$1,$2,$3) RETURNING id", [slug,status,parent])).rows[0].id as number;
      const published = await addPost("published-sentinel", "published");
      const linked = await addPost("linked-trash", "trash");
      const unlinked = await addPost("unlinked-trash", "trash");
      const oldDraft = await addPost("automatic-old", "auto-draft", 8);
      const freshDraft = await addPost("automatic-new", "auto-draft", 2);
      const regularDraft = await addPost("manual-old", "draft", 30);
      const standalonePage = await addPage("trash-page", "trash");
      const revisionPage = await addPage("revision-protected-page", "trash");
      const pageRevision = (await pool.query("INSERT INTO page_revisions(page_id,title) VALUES ($1,'protected page revision') RETURNING id", [revisionPage])).rows[0].id;
      const parentPage = await addPage("parent-page", "trash");
      const childPage = await addPage("child-page", "published", parentPage);
      const linkedHome = await addPost("home-selection-trash", "trash");
      await pool.query("INSERT INTO settings(key,value) VALUES ('homepage',$1::jsonb),('fixture_protected','{\"sentinel\":true}')", [JSON.stringify({hero:{postId:linkedHome}})]);
      for (const days of [1,40,50,60]) await pool.query("INSERT INTO post_revisions(post_id,title,created_at) VALUES ($1,'revision',now()-make_interval(days=>$2))",[published,days]);
      for (const days of [1,2,3]) await pool.query("INSERT INTO post_revisions(post_id,title,created_at) VALUES ($1,'revision',now()-make_interval(days=>$2))",[regularDraft,days]);
      await pool.query("INSERT INTO post_revisions(post_id,title) VALUES ($1,'protected linked revision')",[linked]);
      const comment = async (post: number,status: string,parent: number|null = null) => (await pool.query(
        "INSERT INTO comments(post_id,author_name,author_email,content,status,parent_id) VALUES ($1,'fixture','fixture@test.invalid','fixture',$2,$3) RETURNING id",[post,status,parent])).rows[0].id as number;
      const spamParent = await comment(published,"spam");
      const activeReply = await comment(published,"approved",spamParent);
      const leafSpam = await comment(published,"spam");
      const leafTrash = await comment(published,"trash");
      const linkedComment = await comment(linked,"approved");
      await fixtureCache.set("cf:v1:categories",{fixture:true},-1);
      await fixtureCache.set("cf:v1:menus:locations",{fixture:true},120);
      await fixtureCache.set("cf:v1:session:sensitive",{protected:true},120);
      assert.equal((await app.inject({url:endpoint})).statusCode,401);
      assert.equal((await app.inject({url:endpoint,headers:await headersFor(editor,"editor")})).statusCode,403);
      assert.equal((await app.inject({method:"POST",url:endpoint+"/run",headers:await headersFor(editor,"editor"),payload:{action:"cleanAll",confirmed:true,revision:null,expectedDatabaseCount:0}})).statusCode,403);
      const initial = await call("GET",endpoint);
      assert.equal(initial.counts.allTransients,2); assert.equal(initial.counts.expiredTransients,1);
      assert.equal(initial.unsupported.orphanedPostMeta.includes("no separate"),true);
      await call("PUT",endpoint,{settings:{maxRevisions:101,maxAgeDays:30},revision:null},400);
      await call("PUT",endpoint,{settings:{maxRevisions:1.5,maxAgeDays:30},revision:null},400);
      const saved = await call("PUT",endpoint,{settings:{maxRevisions:2,maxAgeDays:30},revision:initial.revision});
      assert.deepEqual(saved.settings,{maxRevisions:2,maxAgeDays:30});
      const before = await call("GET",endpoint);
      assert.deepEqual([before.counts.revisions,before.counts.autoDrafts,before.counts.trashedPosts,before.counts.spamComments,before.counts.trashedComments],[2,1,2,1,1]);
      assert.equal(before.counts.cleanAll,9); assert.equal(before.skipped.revisions,6);
      assert.equal(before.skipped.trashedPosts,4); assert.equal(before.skipped.spamComments,1);
      await call("POST",endpoint+"/run",{action:"cleanAll",confirmed:false,revision:saved.revision,expectedDatabaseCount:7},400);
      await call("POST",endpoint+"/run",{action:"revisions",confirmed:true,revision:null,expectedDatabaseCount:2},409);
      await call("POST",endpoint+"/run",{action:"trackbacks",confirmed:true,revision:saved.revision,expectedDatabaseCount:0},422);
      await call("POST",endpoint+"/run",{action:"cleanAll",confirmed:true,revision:saved.revision,expectedDatabaseCount:6},409);
      assert.equal((await call("GET",endpoint)).counts.cleanAll,9);
      const result = await call("POST",endpoint+"/run",{action:"cleanAll",confirmed:true,revision:saved.revision,expectedDatabaseCount:7});
      assert.equal(result.removed,9);assert.equal(result.skipped,11);assert.deepEqual(result.errors,[]);
      const after = await call("GET",endpoint); assert.equal(after.counts.cleanAll,0); assert.equal(after.counts.optimizeTables > 0,true);
      const remainingPosts = (await pool.query("SELECT id FROM posts ORDER BY id")).rows.map(r => r.id);
      assert.deepEqual(remainingPosts,[published,linked,freshDraft,regularDraft,linkedHome].sort((a,b)=>a-b));
      const remainingPages = (await pool.query("SELECT id,parent_id FROM pages ORDER BY id")).rows;
      assert.deepEqual(remainingPages,[{id:revisionPage,parent_id:null},{id:parentPage,parent_id:null},{id:childPage,parent_id:parentPage}]);
      assert.deepEqual((await pool.query("SELECT id,page_id FROM page_revisions")).rows,[{id:pageRevision,page_id:revisionPage}]);
      const remainingComments = (await pool.query("SELECT id,parent_id FROM comments ORDER BY id")).rows;
      assert.deepEqual(remainingComments,[{id:spamParent,parent_id:null},{id:activeReply,parent_id:spamParent},{id:linkedComment,parent_id:null}]);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM post_revisions")).rows[0].n,6);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM users")).rows[0].n,2);
      assert.equal((await pool.query("SELECT value FROM settings WHERE key='fixture_protected'")).rows[0].value.sentinel,true);
      assert.deepEqual(await fixtureCache.get("cf:v1:session:sensitive"),{protected:true});
      assert.equal(await fixtureCache.get("cf:v1:menus:locations"),null);
      assert.ok([unlinked,oldDraft,standalonePage,leafSpam,leafTrash].every(Number.isInteger));
      // Unreviewed inbound relationships must still fail closed, not silently cascade.
      await pool.query("CREATE TABLE optimizer_fixture_new_link(id serial PRIMARY KEY, page_id integer REFERENCES pages(id) ON DELETE CASCADE)");
      const unsafePage = await addPage("unknown-link-protected", "trash");
      await pool.query("INSERT INTO optimizer_fixture_new_link(page_id) VALUES ($1)", [unsafePage]);
      await call("GET",endpoint,undefined,503);
      await call("POST",endpoint+"/run",{action:"trashedPosts",confirmed:true,revision:saved.revision,expectedDatabaseCount:1},503);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM pages WHERE id=$1",[unsafePage])).rows[0].n,1);
      // Drop only this test-only table inside the disposable fixture database.
      await pool.query("DROP TABLE optimizer_fixture_new_link");
      await pool.query("UPDATE pages SET status='draft' WHERE id=$1",[unsafePage]);
      const maintenance = await call("POST",endpoint+"/run",{action:"optimizeTables",confirmed:true,revision:saved.revision,expectedDatabaseCount:0});
      assert.equal(maintenance.optimized,after.counts.optimizeTables);assert.equal(maintenance.errors.length,0);
      // Reproduce the reported 100-at-once archive case against actual SQL.
      const originalIds=(await pool.query("INSERT INTO audit_logs(user_id,action,entity_type,entity_id) SELECT $1,'fixture.security_event','fixture',n::text FROM generate_series(1,100) n RETURNING id",[admin])).rows.map(r=>r.id);
      const auditCount=async(action:string)=>(await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action=$1",[action])).rows[0].n;
      const archivedBefore=await auditCount("audit.archive");
      const bulk=await call("POST","/api/admin/audit-records/bulk",{action:"archive",ids:originalIds});
      assert.equal(bulk.updatedIds.length,100);
      assert.equal(await auditCount("audit.archive"),archivedBefore+1);
      const summary=(await pool.query("SELECT id,details FROM audit_logs WHERE action='audit.archive' ORDER BY id DESC LIMIT 1")).rows[0];
      assert.equal(summary.details.record_count,100);
      assert.deepEqual(summary.details.record_ids,originalIds);
      assert.equal((await call("POST","/api/admin/audit-records/bulk",{action:"archive",ids:originalIds})).updatedIds.length,0);
      assert.equal(await auditCount("audit.archive"),archivedBefore+1);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE id=ANY($1::int[])",[originalIds])).rows[0].n,100);
      // Management events can themselves be archived/restored, without erasing evidence.
      await call("DELETE","/api/admin/audit-records/"+summary.id);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_log_archives WHERE audit_log_id=$1",[summary.id])).rows[0].n,1);
      await call("POST","/api/admin/audit-records/"+summary.id+"/restore");
      const restoredBefore=await auditCount("audit.restore");
      assert.equal((await call("POST","/api/admin/audit-records/bulk",{action:"restore",ids:originalIds})).updatedIds.length,100);
      assert.equal(await auditCount("audit.restore"),restoredBefore+1);
      const addAudit=async(days:number,archivedDays:number|null)=>(await pool.query(`WITH event AS (
        INSERT INTO audit_logs(action,entity_type,created_at) VALUES ('audit.archive','fixture',NOW()-make_interval(days=>$1)) RETURNING id
      ), marker AS (INSERT INTO audit_log_archives(audit_log_id,archived_by,archived_at)
        SELECT id,$2,NOW()-make_interval(days=>$3) FROM event WHERE $3::int IS NOT NULL) SELECT id FROM event`,[days,admin,archivedDays])).rows[0].id;
      const eligible=[await addAudit(120,40),await addAudit(100,35)];
      const retained=[await addAudit(120,null),await addAudit(5,40),await addAudit(120,1),summary.id,...originalIds];
      const preview=await call("GET",endpoint);
      assert.equal(preview.counts.archivedAuditLogs,2);
      assert.equal(preview.counts.cleanAll,0);
      await call("POST",endpoint+"/run",{action:"cleanAll",confirmed:true,revision:saved.revision,expectedDatabaseCount:0});
      assert.equal((await call("GET",endpoint)).counts.archivedAuditLogs,2);
      const command={action:"archivedAuditLogs",confirmed:true,revision:saved.revision,expectedDatabaseCount:2};
      assert.equal((await app.inject({method:"POST",url:endpoint+"/run",payload:command})).statusCode,401);
      assert.equal((await app.inject({method:"POST",url:endpoint+"/run",headers:await headersFor(editor,"editor"),payload:command})).statusCode,403);
      await call("POST",endpoint+"/run",{...command,confirmed:false},400);
      await call("POST",endpoint+"/run",{...command,expectedDatabaseCount:3},409);
      await pool.query("CREATE TABLE audit_fixture_link(id integer REFERENCES audit_logs(id) ON DELETE CASCADE)");
      await call("POST",endpoint+"/run",command,503);
      await pool.query("DROP TABLE audit_fixture_link");
      await pool.query("CREATE TABLE audit_fixture_marker_link(id integer REFERENCES audit_log_archives(audit_log_id) ON DELETE CASCADE)");
      await call("POST",endpoint+"/run",command,503);
      await pool.query("DROP TABLE audit_fixture_marker_link");
      const cleaned=await call("POST",endpoint+"/run",command);
      assert.equal(cleaned.removed,2);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE id=ANY($1::int[])",[eligible])).rows[0].n,0);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_log_archives WHERE audit_log_id=ANY($1::int[])",[eligible])).rows[0].n,0);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE id=ANY($1::int[])",[retained])).rows[0].n,retained.length);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action='database_optimizer.cleanup' AND details->>'action'='archivedAuditLogs'")).rows[0].n,1);
      await pool.query(`WITH events AS (INSERT INTO audit_logs(action,entity_type,created_at)
        SELECT 'fixture.old_security','fixture',NOW()-INTERVAL '120 days' FROM generate_series(1,1002) RETURNING id)
        INSERT INTO audit_log_archives(audit_log_id,archived_by,archived_at) SELECT id,$1,NOW()-INTERVAL '40 days' FROM events`,[admin]);
      assert.equal((await call("GET",endpoint)).counts.archivedAuditLogs,1000);
      assert.equal((await call("POST",endpoint+"/run",{...command,expectedDatabaseCount:1000})).removed,1000);
      assert.equal((await call("GET",endpoint)).counts.archivedAuditLogs,2);
    } finally { await app.close(); await pool.end(); await cache.close(); await fixtureCache.close(); }
  } finally {
    if (created) {
      if (!/^cf_optimizer_test_[a-f0-9]{16}$/.test(testDb)) throw new Error("Unexpected test database name");
      await manager.query('DROP DATABASE "' + testDb + '" WITH (FORCE)');
    }
    await manager.end();
  }
});
