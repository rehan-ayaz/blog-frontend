import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
Object.assign(process.env, {
  NODE_ENV:"test", DATABASE_URL:"postgresql://fixture:fixture@127.0.0.1:1/security_fixture",
  CONTENTFLOW_USE_HOSTED_DATABASE:"false", JWT_ACCESS_SECRET:"security-fixture-access-secret",
  JWT_REFRESH_SECRET:"security-fixture-refresh-secret", COOKIE_SECRET:"security-fixture-cookie-secret",
  ENCRYPTION_KEY:"1".repeat(64), TOKEN_ENCRYPTION_KEY:"2".repeat(64),
  REVALIDATE_SECRET:"security-fixture-revalidate-secret", SESSION_SECRET:"security-fixture-session-secret-only"
});
const { registerSecurityCoverage } = await import("../src/plugins/security-coverage.js");

test("route-specific validation runs after auth and preserves valid params/query and UUID routes", async t => {
  const app=Fastify();
  t.after(()=>app.close());
  registerSecurityCoverage(app,async()=>{});
  let hits=0;
  const auth=async(req: any,reply: any)=>{
    if (!req.headers.authorization) return reply.code(401).send({error:"Unauthorized"});
    req.authUser={sub:"3",role:"admin"};
  };
  app.delete("/api/admin/forms/submissions/:subId",{preHandler:auth},async()=>{hits++;return {ok:true}});
  app.get("/api/admin/posts",{preHandler:auth},async()=>{hits++;return {ok:true}});
  app.get("/api/media/files/:id",async()=>{hits++;return {ok:true}});
  app.get("/api/blog/:slug",async()=>({ok:true}));
  const headers={authorization:"fixture"};
  for(const invalid of ["0","-1","1e2","2147483648","abc","2.5"]){
    assert.equal((await app.inject({method:"DELETE",url:"/api/admin/forms/submissions/"+invalid,headers})).statusCode,400);
  }
  assert.equal((await app.inject({method:"DELETE",url:"/api/admin/forms/submissions/0"})).statusCode,401);
  for(const q of ["page=0","limit=1.5","category_id=bad","date=2026-99","sort=sql","page=1&page=2","junk=yes"]){
    assert.equal((await app.inject({url:"/api/admin/posts?"+q,headers})).statusCode,400);
  }
  assert.equal(hits,0);
  assert.equal((await app.inject({method:"DELETE",url:"/api/admin/forms/submissions/22",headers})).statusCode,200);
  assert.equal((await app.inject({url:"/api/admin/posts?page=2&limit=10&category_id=all&date=2026-12&sort=date&dir=desc",headers})).statusCode,200);
  assert.equal((await app.inject({url:"/api/media/files/19e5bb10-cfc1-4b7f-858d-9f3c50fdd249?download=1"})).statusCode,200);
  assert.equal(hits,3);
});

test("strict request payload validation rejects mistaken boolean/string coercions and unknown keys",async t=>{
  const app=Fastify();
  t.after(()=>app.close());
  registerSecurityCoverage(app,async()=>{});
  let reaches=0;
  const handler=async()=>{reaches++;return {ok:true}};
  app.patch("/api/admin/subscribers/:id",handler);
  app.post("/api/admin/comments/:id/reply",handler);
  app.patch("/api/admin/code-manager/integrations/:provider/toggle",handler);
  app.post("/api/public/404-log",handler);
  const cases=[
    ["/api/admin/subscribers/1","PATCH",{status:"unknown"}],
    ["/api/admin/comments/1/reply","POST",{content:123}],
    ["/api/admin/code-manager/integrations/custom/toggle","PATCH",{enabled:"false"}],
    ["/api/public/404-log","POST",{path:"/hello",referrer:{private:"bad"}}],
    ["/api/admin/subscribers/1","PATCH",{status:"active",unknown:"value"}]
  ] as const;
  for(const [url,method,payload] of cases) assert.equal((await app.inject({url,method,payload})).statusCode,400);
  assert.equal(reaches,0);
  assert.equal((await app.inject({url:"/api/admin/comments/1/reply",method:"POST",payload:{content:"Valid reply"}})).statusCode,200);
  assert.equal(reaches,1);
});

test("missing audit events capture actor, action and numeric target only, but not raw bodies or already-logged actions",async t=>{
  const app=Fastify();
  t.after(()=>app.close());
  const records:unknown[]=[];
  registerSecurityCoverage(app,async event=>{records.push(event)});
  const auth=async(req:any)=>{req.authUser={sub:"3",role:"admin"}};
  app.post("/api/admin/pages",{preHandler:auth},async(_req,reply)=>reply.code(201).send({page:{id:19,content:"private response"}}));
  app.put("/api/admin/settings",{preHandler:auth},async()=>({ok:true}));
  app.post("/api/admin/posts",{preHandler:auth},async()=>({ok:true})); // existing event
  app.delete("/api/admin/forms/:id",{preHandler:auth},async(_req,reply)=>reply.code(404).send({error:"Not found"}));
  assert.equal((await app.inject({method:"POST",url:"/api/admin/pages",payload:{content:"private body"}})).statusCode,201);
  assert.equal((await app.inject({method:"PUT",url:"/api/admin/settings",payload:{apiKey:"private secret"}})).statusCode,200);
  assert.equal((await app.inject({method:"POST",url:"/api/admin/posts"})).statusCode,200);
  assert.equal((await app.inject({method:"DELETE",url:"/api/admin/forms/22"})).statusCode,404);
  assert.deepEqual(records,[
    {actorId:3,action:"page.create",entity:"page",entityId:"19",ipAddress:"127.0.0.1"},
    {actorId:3,action:"settings.update",entity:"settings",entityId:"global",ipAddress:"127.0.0.1"}
  ]);
});

test("audit storage failure does not change an already committed success response",async t=>{
  const app=Fastify();t.after(()=>app.close());
  registerSecurityCoverage(app,async()=>{throw new Error("fixture error")});
  app.put("/api/admin/settings",{preHandler:async(req:any)=>{req.authUser={sub:"3",role:"admin"}}},async()=>({ok:true}));
  assert.deepEqual((await app.inject({method:"PUT",url:"/api/admin/settings",payload:{private:"value"}})).json(),{ok:true});
});

test("private attachment filenames are checked and OAuth success is audited without callback values", async t=>{
  const app=Fastify();t.after(()=>app.close());
  const records:unknown[]=[];
  registerSecurityCoverage(app,async event=>{records.push(event)});
  const auth=async(req:any)=>{req.authUser={sub:"3",role:"admin"}};
  app.get("/api/admin/forms/files/:filename",{preHandler:auth},async()=>({ok:true}));
  app.get("/api/admin/settings/smtp/oauth/:provider/callback",{preHandler:auth},async(req,reply)=>reply.redirect("https://example.test/admin/setting/smtp/gmail?oauth="+((req.query as {successful?:string}).successful==="1"?"connected":"failed"),303));
  assert.equal((await app.inject("/api/admin/forms/files/abc.pdf")).statusCode,400);
  assert.equal((await app.inject("/api/admin/forms/files/19e5bb10-cfc1-4b7f-858d-9f3c50fdd249.pdf")).statusCode,200);
  assert.equal((await app.inject("/api/admin/settings/smtp/oauth/gmail/callback?successful=0&code=private")).statusCode,303);
  assert.equal((await app.inject("/api/admin/settings/smtp/oauth/gmail/callback?successful=1&code=private")).statusCode,303);
  assert.deepEqual(records,[{actorId:3,action:"email.oauth_connected",entity:"email",entityId:"global",ipAddress:"127.0.0.1"}]);
});
