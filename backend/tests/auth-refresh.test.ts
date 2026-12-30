import assert from "node:assert/strict";
import test from "node:test";
import cookie from "@fastify/cookie";
import Fastify from "fastify";
import crypto from "node:crypto";
import type { QueryResult, QueryResultRow } from "pg";
import { SignJWT } from "jose";

// Every default test uses injected fixtures; the test database URL is opt-in.
Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:1/refresh_fixture",
  CONTENTFLOW_USE_HOSTED_DATABASE: "false",
  JWT_ACCESS_SECRET: "fixture-access-secret-not-for-use",
  JWT_REFRESH_SECRET: "fixture-refresh-secret-not-for-use",
  COOKIE_SECRET: "fixture-cookie-secret-not-for-use",
  ENCRYPTION_KEY: "12".repeat(32),
  TOKEN_ENCRYPTION_KEY: "ab".repeat(32),
  SESSION_SECRET: "fixture-session-secret-not-for-real-use",
  REVALIDATE_SECRET: "fixture-content-secret-not-for-use",
  GOOGLE_SEARCH_CONSOLE_API_ENABLED: "false",
  GA4_API_ENABLED: "false",
  GOOGLE_ADSENSE_API_ENABLED: "false",
  GOOGLE_AD_MANAGER_API_ENABLED: "false",
  GOOGLE_RECAPTCHA_API_ENABLED: "false",
  GOOGLE_REDIRECT_URI: ""
});

const { authRoutes } = await import("../src/routes/auth.js");
const { pool } = await import("../src/db/pool.js");
const { Recaptcha } = await import("../src/google/recaptcha.js");
const { sha256Hex, signRefreshToken, verifyAccessToken, verifyRefreshToken, hashPasswordAsync,
  verifyPasswordAsync, passwordHashNeedsUpgrade, verifyPassword } = await import("../src/utils/crypto.js");

function result<T extends QueryResultRow>(rows: QueryResultRow[] = [], command = "SELECT"): QueryResult<T> {
  return { command, rowCount: rows.length, oid: 0, rows: rows as T[], fields: [] };
}
const user = { id:24, name:"Fixture User", email:"fixture-user@example.test", role:"author", status:"active", avatar_url:"" };
const legacy = (password:string) => {
  const salt = crypto.randomBytes(16).toString("hex");
  return salt + ":" + crypto.scryptSync(password,salt,64).toString("hex");
};

test("atomic refresh has exactly one concurrent winner, records replay rejection and keeps winning session usable", async (t) => {
  const originalToken = await signRefreshToken(user.id, "fixture-original-session");
  const valid = new Set([sha256Hex(originalToken)]);
  const calls: string[] = [];
  let replacements=0;
  async function repository<T extends QueryResultRow = QueryResultRow>(sql:string, params:unknown[] = []): Promise<QueryResult<T>> {
    calls.push(sql);
    if (sql.startsWith("WITH eligible AS MATERIALIZED")) {
      assert.match(sql, /FOR UPDATE/);
      assert.match(sql, /UPDATE refresh_tokens t SET revoked_at=NOW\(\).*t\.revoked_at IS NULL AND t\.expires_at > NOW\(\)/);
      assert.match(sql, /INSERT INTO refresh_tokens.*FROM consumed RETURNING user_id/);
      assert.equal(params[1],user.id);
      // Model a database committing the whole statement before another can
      // consume the same record; both injections reach this fixture together.
      await new Promise<void>(resolve=>setImmediate(resolve));
      if (!valid.delete(String(params[0]))) return result<T>();
      valid.add(String(params[2]));
      replacements++;
      return result<T>([user]);
    }
    assert.match(sql,/auth\.refresh_rejected/);
    assert.equal(params.length,4);
    assert.equal(params[1],user.id);
    const context=JSON.parse(String(params[3]));
    assert.equal(context.status,"failed");
    assert.equal(context.riskReason,"signed_refresh_rejected");
    assert.doesNotMatch(String(params[3]),/fixture-original-session|cf_refresh_token|JWT/);
    return result<T>();
  }
  const app = Fastify();
  t.after(()=>app.close());
  await app.register(cookie, { secret: process.env.COOKIE_SECRET! });
  await app.register(authRoutes,{recaptcha:new Recaptcha(),refreshQuery:repository});
  const attempt=(token:string)=>app.inject({ method:"POST",url:"/api/auth/refresh",cookies:{cf_refresh_token:token} });
  const [first,second]=await Promise.all([attempt(originalToken),attempt(originalToken)]);
  assert.deepEqual([first.statusCode,second.statusCode].sort(),[200,401]);
  const winner=first.statusCode===200?first:second;
  const loser=first.statusCode===401?first:second;
  assert.equal(replacements,1);
  assert.equal(loser.cookies.length,0,"rejected request must not overwrite winning cookies");
  assert.deepEqual(winner.json(),{ok:true});
  assert.equal(winner.headers["cache-control"],"private, no-store");
  const refresh=winner.cookies.find(c=>c.name==="cf_refresh_token");
  const access=winner.cookies.find(c=>c.name==="cf_access_token");
  assert.ok(refresh&&access);
  assert.notEqual(refresh.value,originalToken);
  assert.equal((await verifyRefreshToken(refresh.value)).sub,String(user.id));
  assert.notEqual((await verifyRefreshToken(refresh.value)).jti,"fixture-original-session");
  assert.equal((await verifyAccessToken(access.value)).role,user.role);
  assert.equal(valid.has(sha256Hex(refresh.value)),true);
  for(const entry of [refresh,access]) {
    assert.equal(entry.httpOnly,true);
    assert.equal(entry.sameSite?.toLowerCase(),"lax");
  }
  assert.equal(refresh.path,"/api/auth");
  assert.equal(refresh.maxAge,7*24*60*60);
  assert.equal(access.path,"/");
  assert.equal(access.maxAge,15*60);
  const hint=winner.cookies.find(c=>c.name==="cf_admin_session");
  assert.equal(app.unsignCookie(decodeURIComponent(hint!.value)).value,"v1:"+sha256Hex(refresh.value));
  assert.equal(hint?.path,"/admin");
  assert.equal(hint?.httpOnly,true);

  assert.equal((await attempt(originalToken)).statusCode,401);
  const sessionOnly=await app.inject({method:"POST",url:"/api/auth/refresh",cookies:{cf_refresh_token:refresh.value,cf_remember:app.signCookie("0")}});
  assert.equal(sessionOnly.statusCode,200);
  assert.equal(sessionOnly.cookies.find(c=>c.name==="cf_refresh_token")?.maxAge,undefined);
  assert.equal(replacements,2);
  assert.equal(calls.filter(sql=>sql.includes("auth.refresh_rejected")).length,2);
  const invalidBody=await app.inject({method:"POST",url:"/api/auth/refresh",payload:{token:"not-supported"},cookies:{cf_refresh_token:refresh.value}});
  assert.equal(invalidBody.statusCode,400);
});

test("legacy hashes verify and upgraded async hashes remain compatible with synchronous seed/utility verification", async () => {
  const password="Fixture-pass!123";
  const old=legacy(password);
  assert.equal(passwordHashNeedsUpgrade(old),true);
  assert.equal(await verifyPasswordAsync(password,old),true);
  const next=await hashPasswordAsync(password);
  assert.match(next,/^scrypt-v2:[a-f0-9]{32}:[a-f0-9]{128}$/);
  assert.equal(passwordHashNeedsUpgrade(next),false);
  assert.equal(verifyPassword(password,next),true);
  assert.equal(await verifyPasswordAsync("wrong-password",next),false);
  assert.equal(verifyPassword(password,old+":injected"),false);
});

test("successful login upgrades exactly the legacy hash and rejects stale account state before issuing cookies", async (t) => {
  const password="Fixture-pass!456";
  let account={...user,password_hash:legacy(password)};
  const oldHash=account.password_hash;
  let issues=0;
  let deny=false;
  t.mock.method(pool,"query",async (sql:string,params:unknown[]=[])=>{
    if(sql.startsWith("SELECT id, name, email")) return result([account]);
    if(sql.includes("auth.login_failed")) {
      assert.equal(params[0],user.id);
      assert.equal(JSON.parse(String(params[2])).status,"failed");
      return result();
    }
    assert.match(sql,/WITH eligible AS/);
    assert.match(sql,/password_hash=\$3/);
    assert.match(sql,/INSERT INTO refresh_tokens/);
    assert.match(sql,/INSERT INTO audit_logs/);
    assert.match(sql,/password_hash_upgraded/);
    assert.equal(params[0],account.id);
    assert.equal(params[2],account.password_hash);
    const context=JSON.parse(String(params[7]));
    assert.equal(context.status,"success");
    assert.match(context.deviceId,/^[a-f0-9]{64}$/);
    assert.match(sql,/auth\.new_device/);
    assert.match(sql,/90 days/);
    assert.doesNotMatch(String(params[7]),/Fixture-pass|user-agent|cf_security_device|password_hash/);
    if(deny)return result();
    if(issues===0){
      assert.match(sql,/UPDATE users SET password_hash=\$5/);
      assert.equal(params[7-1],true);
      assert.match(String(params[4]),/^scrypt-v2:/);
      account={...account,password_hash:String(params[4])};
    } else {
      assert.match(sql,/SELECT id FROM users/);
      assert.equal(params[4],null);
      assert.equal(params[6],false);
    }
    issues++;
    return result([{user_id:account.id}]);
  });
  const app=Fastify();
  t.after(()=>app.close());
  await app.register(cookie, { secret: process.env.COOKIE_SECRET! });
  await app.register(authRoutes,{recaptcha:{allow:async()=>true} as unknown as InstanceType<typeof Recaptcha>});
  const payload={email:account.email,password};
  const first=await app.inject({method:"POST",url:"/api/auth/login",payload});
  assert.equal(first.statusCode,200,first.body);
  assert.equal(first.cookies.length,5);
  const device=first.cookies.find(c=>c.name==="cf_security_device");
  assert.ok(device);
  assert.equal(device.httpOnly,true);
  assert.equal(device.path,"/api");
  assert.notEqual(account.password_hash,oldHash);
  assert.equal(passwordHashNeedsUpgrade(account.password_hash),false);
  const second=await app.inject({method:"POST",url:"/api/auth/login",payload:{...payload,rememberMe:false},cookies:{cf_security_device:device.value}});
  assert.equal(second.statusCode,200,second.body);
  assert.equal(second.cookies.length,4);
  for (const name of ["cf_access_token", "cf_refresh_token", "cf_admin_session", "cf_remember"]) {
    assert.equal(second.cookies.find(c => c.name === name)?.maxAge, undefined, name + " must be a browser-session cookie");
  }
  assert.equal(issues,2);
  deny=true;
  const stale=await app.inject({method:"POST",url:"/api/auth/login",payload});
  assert.equal(stale.statusCode,401);
  assert.equal(stale.cookies.length,0);
  const unexpected=await app.inject({method:"POST",url:"/api/auth/login",payload:{...payload,role:"admin"}});
  assert.equal(unexpected.statusCode,400);
});

test("refresh and access JWT verification reject wrong algorithms and absent expiration",async()=>{
  const refreshSecret=new TextEncoder().encode(process.env.JWT_REFRESH_SECRET!);
  const accessSecret=new TextEncoder().encode(process.env.JWT_ACCESS_SECRET!);
  const noExpiry=await new SignJWT({jti:"fixture"}).setSubject("24").setProtectedHeader({alg:"HS256"}).setIssuedAt().sign(refreshSecret);
  await assert.rejects(()=>verifyRefreshToken(noExpiry));
  const wrongAlgorithm=await new SignJWT({jti:"fixture"}).setSubject("24").setProtectedHeader({alg:"HS384"}).setIssuedAt().setExpirationTime("7d").sign(refreshSecret);
  await assert.rejects(()=>verifyRefreshToken(wrongAlgorithm));
  const accessNoExpiry=await new SignJWT({name:user.name,email:user.email,role:user.role}).setSubject("24").setProtectedHeader({alg:"HS256"}).setIssuedAt().sign(accessSecret);
  await assert.rejects(()=>verifyAccessToken(accessNoExpiry));
});

test("PostgreSQL fixture verifies real atomic upgrade and concurrent rotation SQL", { skip: process.env.CONTENTFLOW_TEST_AUTH_DB !== "1" }, async t=>{
  const {default:dotenv}=await import("dotenv");
  const {readFileSync}=await import("node:fs");
  const {Client,Pool}=await import("pg");
  // An opt-in test can only create a separately named database on the local
  // PostgreSQL service. Never use the content database or a hosted connection.
  const config=dotenv.parse(readFileSync(new URL("../.env",import.meta.url)));
  const localUrl=new URL(config.DATABASE_URL??"postgresql://not-configured.invalid/postgres");
  assert.ok(["localhost","127.0.0.1","[::1]"].includes(localUrl.hostname),"test requires a loopback PostgreSQL URL");
  assert.ok(["postgresql:","postgres:"].includes(localUrl.protocol));
  const name="cf_auth_fixture_"+crypto.randomUUID().replace(/-/g,"").slice(0,16);
  const adminUrl=new URL(localUrl);adminUrl.pathname="/postgres";
  const manager=new Client({connectionString:adminUrl.href,connectionTimeoutMillis:3000});
  await manager.connect();
  let created=false;
  let fixture: InstanceType<typeof Pool>|undefined;
  let app: ReturnType<typeof Fastify>|undefined;
  try {
    await manager.query('CREATE DATABASE "'+name+'"');created=true;
    localUrl.pathname="/"+name;
    fixture=new Pool({connectionString:localUrl.href,max:3,connectionTimeoutMillis:3000});
    await fixture.query("CREATE TABLE users (id SERIAL PRIMARY KEY, name VARCHAR(120) NOT NULL, email VARCHAR(255) NOT NULL UNIQUE, password_hash TEXT NOT NULL, role VARCHAR(32) NOT NULL, status VARCHAR(32) NOT NULL, avatar_url TEXT NOT NULL DEFAULT '');"+
      "CREATE TABLE refresh_tokens (id SERIAL PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,token_hash TEXT NOT NULL UNIQUE,expires_at TIMESTAMPTZ NOT NULL,revoked_at TIMESTAMPTZ,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());"+
      "CREATE TABLE audit_logs (id SERIAL PRIMARY KEY,user_id INTEGER REFERENCES users(id),action VARCHAR(120) NOT NULL,entity_type VARCHAR(64) NOT NULL,entity_id VARCHAR(64) NOT NULL DEFAULT '',details JSONB NOT NULL DEFAULT '{}'::jsonb,ip_address VARCHAR(64) NOT NULL DEFAULT '',security_context JSONB NOT NULL DEFAULT '{}'::jsonb,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
    const password="Fixture-pass!789";
    const oldHash=legacy(password);
    const person=(await fixture.query("INSERT INTO users(name,email,password_hash,role,status) VALUES($1,$2,$3,$4,'active') RETURNING id",[user.name,user.email,oldHash,user.role])).rows[0];
    const q=fixture.query.bind(fixture);
    t.mock.method(pool,"query",q);
    app=Fastify();
    await app.register(cookie, { secret: process.env.COOKIE_SECRET! });
    await app.register(authRoutes,{recaptcha:{allow:async()=>true} as unknown as InstanceType<typeof Recaptcha>,refreshQuery:q});
    const signed=await app.inject({method:"POST",url:"/api/auth/login",payload:{email:user.email,password},headers:{"user-agent":"Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0 Safari/537.36","x-forwarded-for":"198.51.100.22"}});
    assert.equal(signed.statusCode,200,signed.body);
    const browserCookie=signed.cookies.find(c=>c.name==="cf_security_device")!;
    assert.ok(browserCookie);
    const firstEvent=(await fixture.query("SELECT ip_address,security_context FROM audit_logs WHERE action=\'auth.login\'")).rows[0];
    assert.equal(firstEvent.security_context.status,"success");
    assert.equal(firstEvent.security_context.browser,"Chrome");
    assert.equal(firstEvent.security_context.operatingSystem,"Windows");
    assert.equal(firstEvent.security_context.ipScope,"private");
    assert.notEqual(firstEvent.ip_address,"198.51.100.22");
    assert.ok(Number.isSafeInteger(firstEvent.security_context.sessionId));
    assert.match(firstEvent.security_context.deviceId,/^[a-f0-9]{64}$/);
    assert.ok(!JSON.stringify(firstEvent.security_context).includes(browserCookie.value));
    assert.ok(!JSON.stringify(firstEvent.security_context).includes("Mozilla/5.0"));
    assert.equal((await fixture.query("SELECT count(*)::int AS n FROM audit_logs WHERE action=\'auth.new_device\'")).rows[0].n,0);
    const upgraded=(await fixture.query("SELECT password_hash FROM users WHERE id=$1",[person.id])).rows[0].password_hash;
    assert.match(upgraded,/^scrypt-v2:/);
    const secondLogin=await app.inject({method:"POST",url:"/api/auth/login",payload:{email:user.email,password}});
    assert.equal(secondLogin.statusCode,200,secondLogin.body);
    const newDevice=(await fixture.query("SELECT user_id,security_context FROM audit_logs WHERE action=\'auth.new_device\'")).rows;
    assert.equal(newDevice.length,1);
    assert.equal(newDevice[0].user_id,person.id);
    assert.equal(newDevice[0].security_context.riskReason,"new_browser_id");
    assert.notEqual(newDevice[0].security_context.deviceId,firstEvent.security_context.deviceId);
    const oldToken=signed.cookies.find(c=>c.name==="cf_refresh_token")!.value;
    const secondToken=secondLogin.cookies.find(c=>c.name==="cf_refresh_token")!.value;
    const attempt=(token:string)=>app!.inject({method:"POST",url:"/api/auth/refresh",cookies:{cf_refresh_token:token}});
    const attempts=await Promise.all([attempt(oldToken),attempt(oldToken)]);
    assert.deepEqual(attempts.map(r=>r.statusCode).sort(),[200,401],attempts.map(r=>r.body).join(";"));
    const winner=attempts.find(r=>r.statusCode===200)!;
    const rejected=attempts.find(r=>r.statusCode===401)!;
    assert.equal(rejected.cookies.length,0);
    const newToken=winner.cookies.find(c=>c.name==="cf_refresh_token")!.value;
    const state=(await fixture.query("SELECT token_hash,revoked_at FROM refresh_tokens ORDER BY id")).rows;
    assert.equal(state.length,3);
    assert.ok(state.find(row=>row.token_hash===sha256Hex(oldToken))?.revoked_at);
    assert.equal(state.find(row=>row.token_hash===sha256Hex(newToken))?.revoked_at,null);
    assert.equal(state.find(row=>row.token_hash===sha256Hex(secondToken))?.revoked_at,null);
    assert.equal((await attempt(oldToken)).statusCode,401);
    assert.equal((await attempt(newToken)).statusCode,200);
    const rejectedRows=(await fixture.query("SELECT security_context FROM audit_logs WHERE action='auth.refresh_rejected'")).rows;
    assert.equal(rejectedRows.length,2);
    assert.ok(rejectedRows.every(row=>row.security_context.status==="failed" && row.security_context.riskReason==="signed_refresh_rejected" && Number.isSafeInteger(row.security_context.sessionId)));
    const knownLogin=await app.inject({method:"POST",url:"/api/auth/login",payload:{email:user.email,password},cookies:{cf_security_device:browserCookie.value}});
    assert.equal(knownLogin.statusCode,200,knownLogin.body);
    assert.equal(knownLogin.cookies.some(c=>c.name==="cf_security_device"),false);
    assert.equal((await fixture.query("SELECT count(*)::int AS n FROM audit_logs WHERE action='auth.new_device'")).rows[0].n,1);
    const logout=await app.inject({method:"POST",url:"/api/auth/logout",payload:{},cookies:{cf_refresh_token:knownLogin.cookies.find(c=>c.name==="cf_refresh_token")!.value,cf_security_device:browserCookie.value}});
    assert.equal(logout.statusCode,200);
    const logoutEvent=(await fixture.query("SELECT security_context FROM audit_logs WHERE action='auth.logout'")).rows[0].security_context;
    assert.equal(logoutEvent.status,"success");
    assert.equal(logoutEvent.deviceId,firstEvent.security_context.deviceId);
    assert.ok(Number.isSafeInteger(logoutEvent.sessionId));
  } finally {
    if(app)await app.close();
    if(fixture)await fixture.end();
    if(created){
      if(!/^cf_auth_fixture_[a-f0-9]{16}$/.test(name))throw Error("Invalid fixture database name");
      await manager.query('DROP DATABASE "'+name+'" WITH (FORCE)');
    }
    await manager.end();
  }
});
