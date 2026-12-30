import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import cookie from "@fastify/cookie";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL ??= "postgresql://postgres:postgres@127.0.0.1:5432/contentflow";
process.env.JWT_ACCESS_SECRET = "test-access-secret-audit-123456";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret-audit-123456";
process.env.COOKIE_SECRET = "test-cookie-secret-audit-123456";
process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.TOKEN_ENCRYPTION_KEY = "ab".repeat(32);
process.env.SESSION_SECRET = "test-only-audit-secret-never-deploy";
process.env.REVALIDATE_SECRET = "test-only-audit-revalidation";
const { auditRecordsRoutes } = await import("../src/routes/audit-records.js");
const { adminRoutes } = await import("../src/routes/admin.js");
const { authRoutes } = await import("../src/routes/auth.js");
const { pool } = await import("../src/db/pool.js");
const { signAccessToken } = await import("../src/utils/crypto.js");

test("audit mutation routes require admin authorization and validate IDs before querying audit records", async (t) => {
  t.mock.method(pool, "query", async (sql: string, params: unknown[]) => {
    assert.match(sql, /^SELECT name, email, role FROM users/);
    return { rows: [{ name: "Test Staff", email: "staff@example.test", role: params[0] === "2" ? "admin" : "author" }] };
  });
  const app = Fastify();
  await app.register(cookie);
  await app.register(auditRecordsRoutes);
  const authorToken = await signAccessToken({ sub: "1", email: "author@example.test", role: "author", name: "Test Author" });
  const adminToken = await signAccessToken({ sub: "2", email: "admin@example.test", role: "admin", name: "Test Admin" });
  const headers = (token: string) => ({ authorization: `Bearer ${token}` });
  try {
    assert.equal((await app.inject({ method: "DELETE", url: "/api/admin/audit-records/1" })).statusCode, 401);
    assert.equal((await app.inject({ method: "DELETE", url: "/api/admin/audit-records/1", headers: headers(authorToken) })).statusCode, 403);
    assert.equal((await app.inject({ method: "POST", url: "/api/admin/audit-records/1/restore", headers: headers(authorToken) })).statusCode, 403);
    assert.equal((await app.inject({ method: "DELETE", url: "/api/admin/audit-records/0", headers: headers(adminToken) })).statusCode, 400);
    assert.equal((await app.inject({ method: "POST", url: "/api/admin/audit-records/no/restore", headers: headers(adminToken) })).statusCode, 400);
    assert.equal((await app.inject({ method: "GET", url: "/api/admin/audit-records?view=invalid", headers: headers(adminToken) })).statusCode, 400);
  } finally { await app.close(); }
});

test("notification counts deny authors and only show security totals to administrators", async (t) => {
  const app = Fastify();
  await app.register(cookie);
  await app.register(adminRoutes);
  await app.register(auditRecordsRoutes);
  const roles = ["author", "editor", "admin"];
  const query = t.mock.method(pool, "query", async (sql: string, params: unknown[]) => {
    if (sql.startsWith("SELECT name, email, role FROM users")) return { rows: [{ name: "Test User", email: "test@example.test", role: roles[Number(params[0]) - 1] }] };
    return { rows: [{ unreadForms: 2, pendingComments: 3, securityAlerts: params[0] ? 4 : null }] };
  });

  const auth = async (role: string) => ({
    authorization: `Bearer ${await signAccessToken({ sub: String(roles.indexOf(role) + 1), email: "test@example.test", role, name: "Test User" })}`
  });
  try {
    const url = "/api/admin/notification-counts";
    assert.equal((await app.inject({ url })).statusCode, 401);
    assert.equal(query.mock.callCount(), 0);

    const author = await auth("author");
    assert.equal((await app.inject({ url, headers: author })).statusCode, 403);
    const response = await app.inject({ url, headers: await auth("editor") });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "private, no-store");
    assert.deepEqual(response.json(), { unreadForms: 2, pendingComments: 3, securityAlerts: null });
    assert.equal((await app.inject({ url: "/api/admin/audit-records?filter=security", headers: author })).statusCode, 403);
    assert.equal(query.mock.calls.filter(({ arguments: [sql] }) => !String(sql).startsWith("SELECT name, email, role FROM users")).length, 1);

    const result = await app.inject({ url, headers: await auth("admin") });
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.json(), { unreadForms: 2, pendingComments: 3, securityAlerts: 4 });
  } finally {
    await app.close();
  }
});

test("failed sign-in records an anonymous event and keeps the generic error response", async (t) => {
  const app = Fastify();
  await app.register(authRoutes, { recaptcha: { allow: async () => true } });
  const query = t.mock.method(pool, "query", async () => ({ rows: [] }));
  try {
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "missing@example.test", password: "not-the-password" }
    });
    assert.equal(response.statusCode, 401);
    assert.deepEqual(response.json(), { error: "Invalid email or password" });
    assert.equal(query.mock.callCount(), 2);
    const [sql, params] = query.mock.calls[1].arguments as unknown as [string, unknown[]];
    assert.match(sql, /auth\.login_failed/);
    assert.match(sql, /security_context/);
    assert.equal(params[0], null);
    assert.equal(params.length, 3);
    const context = JSON.parse(String(params[2]));
    assert.equal(context.status, "failed");
    assert.equal(context.riskReason, "invalid_credentials");
    assert.equal(context.deviceId, undefined);
    assert.doesNotMatch(JSON.stringify(params), /missing@example\.test|not-the-password|cookie|token_hash/);
    assert.equal(response.cookies.length, 0);
  } finally {
    await app.close();
  }
});

test("audit bulk operations are admin-only, strict and preserve immutable audit events", async t=>{
  const calls:string[]=[];
  const mocked=t.mock.method(pool,"query",async(sql:string,params:unknown[])=>{
    if(sql.startsWith("SELECT name, email, role FROM users"))return {rows:[{name:"Fixture",email:"fixture@example.test",role:params[0]==="2"?"admin":"editor"}]};
    calls.push(sql);
    assert.deepEqual(params.slice(0,2),[[7,8],2]);
    assert.match(sql,/id=ANY\(\$1::int\[\]\)/);
    assert.doesNotMatch(sql,/action NOT IN/);
    assert.match(sql,/INSERT INTO audit_logs/);
    assert.match(sql,/jsonb_agg\(audit_log_id ORDER BY audit_log_id\)/);
    assert.match(sql,/HAVING count\(\*\)>0/);
    assert.doesNotMatch(sql,/DELETE FROM audit_logs/);
    return {rows:[{id:7}],rowCount:1};
  });
  const app=Fastify();await app.register(cookie);await app.register(auditRecordsRoutes);
  try{
    const url="/api/admin/audit-records/bulk";
    const headers=async(id:string,role:string)=>({authorization:"Bearer "+await signAccessToken({sub:id,role,name:"Fixture",email:"fixture@example.test"})});
    const admin=await headers("2","admin"), editor=await headers("1","editor");
    assert.equal((await app.inject({method:"POST",url,payload:{ids:[7],action:"archive"}})).statusCode,401);
    assert.equal((await app.inject({method:"POST",url,headers:editor,payload:{ids:[7],action:"archive"}})).statusCode,403);
    for(const invalid of [{ids:[],action:"archive"},{ids:[1,1],action:"restore"},{ids:["1"],action:"archive"},{ids:[0],action:"archive"},{ids:[1],action:"delete"},{ids:[1],action:"archive",extra:true}]){
      assert.equal((await app.inject({method:"POST",url,headers:admin,payload:invalid})).statusCode,400);
    }
    assert.equal(calls.length,0);
    for(const action of ["archive","restore"]){
      const response=await app.inject({method:"POST",url,headers:admin,payload:{ids:[7,8],action}});
      assert.equal(response.statusCode,200,response.body);
      assert.deepEqual(response.json(),{updatedIds:[7],skipped:1});
    }
    assert.match(calls[0]!,/INSERT INTO audit_log_archives/);
    assert.match(calls[1]!,/DELETE FROM audit_log_archives/);
    assert.ok(mocked.mock.callCount()>2);
  }finally{await app.close();}
});
