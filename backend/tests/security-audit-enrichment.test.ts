import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
Object.assign(process.env,{
  NODE_ENV:"test", DATABASE_URL:"postgresql://fixture:fixture@127.0.0.1:1/security_audit_fixture",
  CONTENTFLOW_USE_HOSTED_DATABASE:"false", JWT_ACCESS_SECRET:"audit-enrichment-fixture-access-secret",
  JWT_REFRESH_SECRET:"audit-enrichment-fixture-refresh-secret", COOKIE_SECRET:"audit-enrichment-fixture-cookie-secret",
  ENCRYPTION_KEY:"1".repeat(64),TOKEN_ENCRYPTION_KEY:"2".repeat(64),
  REVALIDATE_SECRET:"audit-enrichment-fixture-revalidation",SESSION_SECRET:"audit-enrichment-fixture-session-secret"
});
const {publicSecurityContext}=await import("../src/utils/security-context.js");
const {auditRecordsRoutes}=await import("../src/routes/audit-records.js");
const {adminRoutes}=await import("../src/routes/admin.js");
const {pool}=await import("../src/db/pool.js");
const {signAccessToken}=await import("../src/utils/crypto.js");

test("security context allowlist preserves only bounded metadata, never raw tokens or user-agent values",()=>{
  const permitted={deviceType:"Desktop / Laptop",operatingSystem:"Windows",browser:"Chrome",browserVersion:"120.0.1.2",
    city:"Fixture City",region:"CA",country:"US",locationSource:"Recorded IP location (approximate)",
    ipScope:"public",deviceId:"a".repeat(64),status:"success",riskReason:"new_device",sessionId:14};
  assert.deepEqual(publicSecurityContext({...permitted,token:"private",authorization:"Bearer private",userAgent:"raw private header",cookie:"private"}),permitted);
  assert.deepEqual(publicSecurityContext({deviceId:"raw-cookie",browserVersion:"a secret",sessionId:"14",status:"blocked",country:"invalid",city:"foo\nbar",bad:"value"}),{});
});

test("security metadata and legacy IP/details are admin-only; retention is bounded and never deletes records",async t=>{
  const fixture={id:10,action:"auth.login_failed",entity_type:"user",entity_id:"",ip_address:"203.0.113.5",created_at:"recent",
    user_name:"Fixture",security_context:{browser:"Chrome",status:"failed",sessionId:9,cookie:"raw private"}};
  let sweeps=0;
  t.mock.method(pool,"query",async(sql:string,params:unknown[]=[])=>{
    if(sql.startsWith("SELECT name, email, role FROM users")) return {rows:[{name:"Fixture",email:"fixture@example.test",role:params[0]==="2"?"admin":"editor"}]};
    if(sql.includes("WITH expired AS")) {
      sweeps++;
      assert.match(sql,/INTERVAL '90 days'/);
      assert.match(sql,/LIMIT 500 FOR UPDATE SKIP LOCKED/);
      assert.match(sql,/SET security_context='\{\}'::jsonb/);
      assert.doesNotMatch(sql,/DELETE FROM audit_logs|SET ip_address|SET details/);
      return {rows:[]};
    }
    assert.match(sql,/CASE WHEN \$[14]::boolean/);
    assert.match(sql,/a\.created_at >= NOW\(\)-INTERVAL '90 days'/);
    if(sql.includes("FROM audit_logs a LEFT JOIN users")) return {rows:[{...fixture,user_email:"fixture@example.test",details:{private:"old"}}]};
    return {rows:[fixture]};
  });
  const app=Fastify();t.after(()=>app.close());await app.register(cookie);await app.register(auditRecordsRoutes);await app.register(adminRoutes);
  const auth=async(id:string,role:string)=>({authorization:"Bearer "+await signAccessToken({sub:id,role,email:"fixture@example.test",name:"Fixture"})});
  const editor=await auth("1","editor"),admin=await auth("2","admin");
  const ordinary=await app.inject({url:"/api/admin/audit-records",headers:editor});
  assert.equal(ordinary.statusCode,200,ordinary.body);
  const editorRow=ordinary.json().items[0];
  assert.equal(editorRow.ip_address,"");
  assert.equal("security_context" in editorRow,false);
  assert.equal(ordinary.json().canManage,false);
  assert.equal(sweeps,0);
  assert.equal((await app.inject({url:"/api/admin/audit-records?filter=security",headers:editor})).statusCode,403);
  const adminList=await app.inject({url:"/api/admin/audit-records?filter=security",headers:admin});
  assert.equal(adminList.statusCode,200,adminList.body);
  assert.equal(adminList.headers["cache-control"],"private, no-store");
  assert.equal(adminList.json().canManage,true);
  assert.deepEqual(adminList.json().items[0].security_context,{browser:"Chrome",status:"failed",sessionId:9});
  assert.equal(adminList.json().items[0].ip_address,fixture.ip_address);
  assert.equal(sweeps,1);
  await app.inject({url:"/api/admin/audit-records",headers:admin});
  assert.equal(sweeps,1);
  const legacy=await app.inject({url:"/api/admin/audit-logs",headers:editor});
  assert.equal(legacy.statusCode,200,legacy.body);
  const legacyRow=legacy.json().items[0];
  assert.equal("security_context" in legacyRow,false);
  assert.equal(legacyRow.ip_address,"");
  assert.equal(legacyRow.user_email,null);
  assert.deepEqual(legacyRow.details,{});
});

test("admin password, role and status changes write precise audit events in their mutation transaction",async t=>{
  const commands:string[]=[],audits:unknown[][]=[];
  const client={
    query:async(sql:string,params:unknown[]=[])=>{
      commands.push(sql);
      if(sql.includes("SELECT role,status FROM users WHERE id=$1")) return {rows:[{role:"admin",status:"active"}]};
      if(sql.includes("SELECT id,role,status FROM users")) return {rows:[{id:3,role:"editor",status:"active"}]};
      if(sql.startsWith("UPDATE users SET")) {
        assert.notEqual(params[6],"FixturePass123!");
        return {rows:[{id:3,role:"author",status:"inactive",name:"Fixture",email:"target@example.test"}]};
      }
      if(sql.startsWith("INSERT INTO audit_logs")) audits.push(params);
      return {rows:[]};
    },
    release(){}
  };
  t.mock.method(pool,"query",async()=>({rows:[{name:"Fixture",email:"fixture@example.test",role:"admin"}]}));
  t.mock.method(pool,"connect",async()=>client);
  const app=Fastify();t.after(()=>app.close());await app.register(cookie);await app.register(adminRoutes);
  const auth={authorization:"Bearer "+await signAccessToken({sub:"2",role:"admin",email:"fixture@example.test",name:"Fixture"})};
  const response=await app.inject({method:"PUT",url:"/api/admin/users/3",headers:auth,payload:{name:"Fixture",email:"target@example.test",password:"FixturePass123!",allowMediumPassword:true,role:"author",status:"inactive"}});
  assert.equal(response.statusCode,200,response.body);
  assert.deepEqual(audits.map(row=>row[1]),["user.update","user.password_change","user.role_change","user.status_change"]);
  assert.ok(audits.every(row=>row[0]===2&&row[2]==="3"&&JSON.parse(String(row[5])).status==="success"));
  assert.ok(audits.every(row=>!JSON.stringify(row).includes("FixturePass123!")));
  assert.ok(commands.indexOf("COMMIT")>commands.findLastIndex(sql=>sql.startsWith("INSERT INTO audit_logs")));
});
