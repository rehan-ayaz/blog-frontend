import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { contactFormLookup, readContactFormSelection, contactFormIdSchema } from "../src/contact-form-selection.js";

const { adminRoutes } = await import("../src/routes/admin.js");
const { formsRoutes } = await import("../src/routes/forms.js");
const { pool } = await import("../src/db/pool.js");
const { cache } = await import("../src/cache/redis.js");
const { signAccessToken } = await import("../src/utils/crypto.js");

test("legacy, hidden and invalid contact settings remain distinct", () => {
  assert.deepEqual(contactFormLookup(readContactFormSelection(undefined)), {slug:"contact-inquiry"});
  assert.equal(contactFormLookup(readContactFormSelection(null)), null);
  assert.deepEqual(contactFormLookup(readContactFormSelection(42)), {id:42});
  for (const invalid of ["42", {}, -1, 0, 1.5, Number.MAX_SAFE_INTEGER]) {
    assert.equal(contactFormIdSchema.safeParse(invalid).success, false);
    assert.equal(contactFormLookup(readContactFormSelection(invalid)), null);
  }
});

test("actual admin and public API preserve selection by ID, reject drafts and hide deleted forms", async t => {
  const forms = [
    {id:1,name:"Legacy",slug:"contact-inquiry",status:"published",settings:{},styling:{},notifications:{secret:"not-projected"}},
    {id:2,name:"Alternate",slug:"alternate",status:"published",settings:{captcha_enabled:false},styling:{},notifications:{secret:"not-projected"}},
    {id:3,name:"Draft",slug:"draft",status:"draft",settings:{},styling:{},notifications:{}}
  ];
  let stored: unknown;
  const writes: unknown[] = [];
  t.mock.method(pool,"query",async(sql:string,params:unknown[]=[])=>{
    if(sql.startsWith("SELECT name, email, role FROM users"))return {rows:[{name:"Fixture",email:"admin@example.test",role:"admin"}]};
    if(sql.includes("SELECT value FROM settings WHERE key = $1"))return {rows:stored===undefined?[]:[{value:stored}]};
    if(sql.startsWith("SELECT id FROM forms WHERE id"))return {rows:forms.filter(f=>f.id===params[0]&&f.status==="published")};
    if(sql.includes("FROM forms WHERE")&&sql.includes("status = 'published'")){
      const row = forms.find(f=>f.status==="published" && (sql.includes("WHERE id =") ? f.id===params[0] : f.slug===params[0]));
      if(!row)return {rows:[]};
      const { notifications: _private, ...projected } = row;
      return {rows:[projected]};
    }
    if(sql.includes("FROM form_steps"))return {rows:[{id:11,step_key:"step1",title:"Step",sort_order:0}]};
    if(sql.includes("FROM form_fields"))return {rows:[{id:12,field_key:"email",type:"email",label:"Email",name:"email"}]};
    if(sql.startsWith("INSERT INTO settings")){assert.equal(params[0],"contact_form_id");stored=JSON.parse(String(params[1]));writes.push(stored);return {rows:[]};}
    throw new Error("Unexpected fixture query");
  });
  t.mock.method(cache,"bumpVersion",async()=>1);
  t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:200}));
  const app=Fastify();
  await app.register(cookie);
  await app.register(adminRoutes);
  await app.register(formsRoutes);
  const token=await signAccessToken({sub:"1",name:"Fixture",email:"admin@example.test",role:"admin"});
  const url="/api/forms/contact/current";
  const save=(contact_form_id:unknown,authorized=true)=>app.inject({method:"PUT",url:"/api/admin/settings",headers:authorized?{authorization:"Bearer "+token}:{},payload:{contact_form_id}});
  try {
    assert.equal((await app.inject(url)).json().form.slug,"contact-inquiry");
    assert.equal((await save(2,false)).statusCode,401);
    for(const invalid of [3,999,"2",0,-1,1.3])assert.equal((await save(invalid)).statusCode,400);
    assert.deepEqual(writes,[]);
    assert.equal((await save(2)).statusCode,200);
    let result=await app.inject(url);
    assert.equal(result.statusCode,200);
    assert.equal(result.json().form.slug,"alternate");
    assert.equal(result.json().form.settings.captcha_enabled,true);
    assert.equal(result.json().form.notifications,undefined);
    assert.equal(result.json().fields[0].name,"email");
    assert.equal(result.json().steps[0].step_key,"step1");
    const alternate=forms.find(f=>f.id===2)!;
    alternate.slug="renamed";
    result=await app.inject(url);
    assert.equal(result.json().form.slug,"renamed");
    assert.equal((await app.inject("/api/forms/renamed")).json().form.settings.captcha_enabled,true);
    alternate.status="draft";
    assert.equal((await app.inject(url)).statusCode,404);
    alternate.status="published";
    forms.splice(forms.indexOf(alternate),1);
    assert.equal((await app.inject(url)).statusCode,404);
    assert.equal((await save(null)).statusCode,200);
    assert.equal((await app.inject(url)).statusCode,404);
    assert.deepEqual(writes,[2,null]);
    assert.equal((await app.inject("/api/forms/contact-inquiry")).statusCode,200);
  } finally {await app.close();}
});
test("selected alternate form cannot bypass configured contact verification through direct API submission", async t => {
  t.mock.method(pool,"query",async(sql:string)=>{
    if(sql.includes("SELECT * FROM forms WHERE slug"))return {rows:[{id:2,form_uid:"fixture",name:"Alternate",status:"published",settings:{},notifications:{}}]};
    if(sql.includes("SELECT * FROM form_fields"))return {rows:[]};
    if(sql.includes("SELECT value FROM settings"))return {rows:[{value:2}]};
    throw new Error("No submission may be written before contact verification");
  });
  let verified=false;
  const recaptcha = {
    allow: async (reply: import("fastify").FastifyReply, action: string, token?: string) => {
      assert.equal(action,"contact");
      assert.equal(token,"fixture-token");
      verified=true;
      reply.code(403).send({error:"fixture rejected"});
      return false;
    }
  } as unknown as import("../src/google/recaptcha.js").Recaptcha;
  const app=Fastify();
  await app.register(formsRoutes,{recaptcha});
  try {
    const response=await app.inject({method:"POST",url:"/api/forms/alternate/submit",payload:{data:{},recaptchaToken:"fixture-token"}});
    assert.equal(response.statusCode,403);
    assert.equal(verified,true);
  } finally {await app.close();}
});