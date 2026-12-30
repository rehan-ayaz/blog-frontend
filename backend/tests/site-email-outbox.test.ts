import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import test from "node:test";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import type { FastifyInstance } from "fastify";

const secret = () => randomBytes(32).toString("hex");
Object.assign(process.env, {
  NODE_ENV:"test", DATABASE_URL:"postgresql://fixture:fixture@127.0.0.1:9/site_email_never_connect",
  CONTENTFLOW_USE_HOSTED_DATABASE:"false", NEXT_PUBLIC_SITE_URL:"http://127.0.0.1:9",
  REDIS_URL:"redis://127.0.0.1:1", JWT_ACCESS_SECRET:secret(), JWT_REFRESH_SECRET:secret(),
  COOKIE_SECRET:secret(), SESSION_SECRET:secret(), ENCRYPTION_KEY:secret(), TOKEN_ENCRYPTION_KEY:secret(), REVALIDATE_SECRET:secret(),
  SITE_EMAIL_WORKER_SECRET:secret()
});
delete process.env.DATABASE_SSL_CA;

test("email delivery does not retry ambiguous sends or permanent failures", async () => {
  const {deliveryTransition} = await import("../src/utils/site-email-outbox.js");
  assert.equal(deliveryTransition({status:"temporary"},1),"deferred");
  assert.equal(deliveryTransition({status:"temporary"},4),"failed");
  assert.equal(deliveryTransition({status:"unknown"},1),"review");
  assert.equal(deliveryTransition({status:"disabled"},1),"disabled");
  assert.equal(deliveryTransition({status:"accepted"},1),"accepted");
  assert.equal(deliveryTransition({status:"permanent"},1),"failed");
});

test("email worker denies anonymous requests and rejects HEAD", async () => {
  const {siteEmailWorkerRoutes}=await import("../src/routes/site-email-worker.js");
  const app=Fastify();
  try {
    await app.register(cookie);
    await app.register(siteEmailWorkerRoutes);
    const result=await app.inject("/api/internal/site-email/drain");
    assert.equal(result.statusCode,401);
    assert.equal((await app.inject({url:"/api/internal/site-email/drain",method:"POST",headers:{authorization:"Bearer wrong"}})).statusCode,401);
    assert.equal((await app.inject({url:"/api/internal/site-email/drain",method:"HEAD"})).statusCode,404);
    assert.equal((await app.inject("/api/admin/settings/smtp/delivery")).statusCode,401);
  } finally { await app.close(); }
});

const fixture = process.env.CONTENTFLOW_PGLITE_TEST_MODULE;
interface DbFixture {
  exec(sql:string):Promise<unknown>;
  query<T=Record<string,unknown>>(sql:string, params?:unknown[]):Promise<{rows:T[]; affectedRows?:number}>;
  close():Promise<void>;
}

test("isolated PostgreSQL: Contact Us and other form delivery, private queue, retry, and no fake newsletter send", {
  skip: fixture ? false : "Optional: set CONTENTFLOW_PGLITE_TEST_MODULE to isolated PGlite entry point",
  timeout: 65_000
}, async (t) => {
  assert.ok(fixture);
  const {PGlite} = await import(pathToFileURL(fixture).href) as {PGlite:new()=>DbFixture};
  const db=new PGlite();
  let app:FastifyInstance|undefined;
  const migration=(n:string)=>readFileSync(new URL("../src/db/" + n,import.meta.url),"utf8");
  try {
    await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;");
    await db.exec(migration("schema.sql"));
    await db.exec(migration("migrations/015_site_email_outbox.sql"));
    const privilege=await db.query<{ok:boolean}>("SELECT NOT has_table_privilege('anon','site_email_outbox','SELECT') AND NOT has_table_privilege('authenticated','site_email_reply_limits','SELECT') AS ok");
    assert.equal(privilege.rows[0]?.ok,true);
    const {pool}=await import("../src/db/pool.js");
    const adapt=async (sql:string,args?:unknown[])=>{
      const result=await db.query(sql,args);
      return { ...result,rowCount:result.rows.length || result.affectedRows || 0 };
    };
    t.mock.method(pool,"query",adapt);
    t.mock.method(pool,"connect",async()=>({query:adapt,release:()=>{}}));
    const {signAccessToken, encryptSecret}=await import("../src/utils/crypto.js");
    const {siteEmailWorkerRoutes}=await import("../src/routes/site-email-worker.js");
    const {formsRoutes}=await import("../src/routes/forms.js");
    const {adminRoutes}=await import("../src/routes/admin.js");
    const {drainSiteEmail, visitorReply}=await import("../src/utils/site-email-outbox.js");

    await db.query(
      "INSERT INTO settings (key,value,is_encrypted) VALUES ('contact_smtp_config',$1::jsonb,true) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,is_encrypted=true",
      [JSON.stringify(encryptSecret(JSON.stringify({enabled:true,host:"smtp.example.com",port:587,username:"fixture",password:secret(),fromEmail:"mailer@example.com",fromName:"Fixture"})))]
    );
    const createForm=async (slug:string,optin:boolean)=>{
      const inserted=await db.query<{id:number}>(
        "INSERT INTO forms (form_uid,name,slug,status,notifications) VALUES ($1,$2,$3,'published',$4::jsonb) RETURNING id",
        ["TEST-"+slug,slug,slug,JSON.stringify({admin_enabled:true,admin_emails:"admin@example.com; second@example.com",
          admin_message:"Private body: {message}",user_enabled:true,user_delivery_enabled:optin,user_email_field:"email",
          user_subject:"Do not send public content: {message}",user_message:"Unsafe old template: {message}"})]);
      const form=inserted.rows[0]!.id;
      await db.query("INSERT INTO form_fields (form_id,field_key,type,label,name) VALUES ($1,'email','email','Email','email'),($1,'message','textarea','Message','message')",[form]);
      return form;
    };
    const contact = await createForm("contact-inquiry",true);
    await createForm("other-contact",false);
    const actor=await db.query<{id:number}>("INSERT INTO users(name,email,password_hash,role,status) VALUES ('Fixture','fixture@example.com','unused','admin','active') RETURNING id");
    const token=await signAccessToken({sub:String(actor.rows[0]!.id),name:"Fixture",email:"fixture@example.com",role:"admin"});
    const campaign=await db.query<{id:number}>("INSERT INTO newsletter_campaigns(subject,template_name,content_html,status) VALUES ('Fixture','announcement','fixture','draft') RETURNING id");
    app=Fastify();
    await app.register(cookie);
    await app.register(formsRoutes);
    await app.register(adminRoutes);
    await app.register(siteEmailWorkerRoutes);
    const req=async (slug:string)=>app!.inject({url:"/api/forms/"+slug+"/submit",method:"POST",
      payload:{data:{email:"visitor@example.com",message:"fixture-only"}}});
    assert.equal((await req("other-contact")).statusCode,201);
    assert.equal((await db.query("SELECT id FROM site_email_outbox")).rows.length,0,"legacy sender only delivers Contact Us");
    const profile={host:"smtp.example.com",port:587,username:"fixture",password:secret(),fromEmail:"mailer@example.com",
      fromName:"Fixture",region:"default",transport:"smtp",rev:"fixture",verified:true,testAccepted:true,oauthRevision:null};
    await db.query("INSERT INTO settings (key,value,is_encrypted) VALUES ('contentflow_email_profiles',$1::jsonb,true)",
      [JSON.stringify(encryptSecret(JSON.stringify({profiles:{other:profile},active:{id:"other",profile}})))]);
    const submitted=await req("contact-inquiry");
    assert.equal(submitted.statusCode,201,submitted.body);
    assert.equal((await req("contact-inquiry")).statusCode,201);
    assert.equal((await req("other-contact")).statusCode,201);
    const submissionCount=await db.query<{c:number}>("SELECT count(*)::int AS c FROM form_submissions WHERE form_id=$1",[contact]);
    assert.equal(submissionCount.rows[0]?.c,2);
    const stored=await db.query<{id:string;event:string;payload:string}>("SELECT id,event,payload FROM site_email_outbox ORDER BY created_at,id");
    assert.equal(stored.rows.length,7);
    assert.equal(stored.rows.filter((x)=>x.event==="form_reply").length,1,"recipient throttling and explicit opt-in");
    assert.ok(stored.rows.every((x)=>!x.payload.includes("example.com") && !x.payload.includes("fixture-only")));
    const seen:Array<{recipient:string;subject:string;text:string;idempotencyKey?:string}>=[];
    const run=await drainSiteEmail(async(msg)=>{
      seen.push(msg);
      if (msg.recipient==="visitor@example.com") {
        assert.equal(msg.subject,visitorReply.subject);
        assert.equal(msg.text,visitorReply.text);
        return {status:"accepted",provider:"mock",messageId:"synthetic-visitor"};
      }
      if (msg.recipient==="admin@example.com") return {status:"temporary",provider:"mock"};
      return {status:"unknown",provider:"mock"};
    },10);
    assert.deepEqual(run,{accepted:1,deferred:3,failed:0,review:3,disabled:0});
    assert.ok(seen.every((m)=>m.idempotencyKey?.startsWith("contentflow-email-")));
    const metadata=await app.inject({url:"/api/admin/settings/smtp/delivery",headers:{authorization:"Bearer "+token}});
    assert.equal(metadata.statusCode,200,metadata.body);
    assert.ok(!metadata.body.includes("example.com") && !metadata.body.includes("fixture-only"));
    assert.equal(metadata.json().items.length,7);
    const noImmediateRetry=await drainSiteEmail(async()=>{throw Error("unexpected repeat");},10);
    assert.deepEqual(noImmediateRetry,{accepted:0,deferred:0,failed:0,review:0,disabled:0});
    await db.query("UPDATE site_email_outbox SET next_attempt_at=NOW() WHERE status='deferred'");
    const next=await drainSiteEmail(async(msg)=>{
      assert.ok(seen.some((m)=>m.idempotencyKey===msg.idempotencyKey));
      return {status:"accepted",provider:"mock",messageId:"synthetic-admin"};
    },10);
    assert.equal(next.accepted,3);
    const expiredPayloads=await db.query<{c:number}>("SELECT count(*)::int AS c FROM site_email_outbox WHERE payload IS NOT NULL");
    assert.equal(expiredPayloads.rows[0]?.c,0);
    const beforeDelete=await req("other-contact");
    assert.equal(beforeDelete.statusCode,201);
    const deletedId=beforeDelete.json().submissionId;
    assert.equal((await db.query("SELECT id FROM site_email_outbox WHERE submission_id=$1",[deletedId])).rows.length,2);
    await db.query("DELETE FROM form_submissions WHERE id=$1",[deletedId]);
    assert.equal((await db.query("SELECT id FROM site_email_outbox WHERE submission_id=$1",[deletedId])).rows.length,0);
    const refusedCampaign=await app.inject({url:"/api/admin/newsletter/campaigns/" + campaign.rows[0]!.id + "/send",method:"POST",headers:{authorization:"Bearer "+token}});
    assert.equal(refusedCampaign.statusCode,409,refusedCampaign.body);
    const campaignState=await db.query<{status:string}>("SELECT status FROM newsletter_campaigns WHERE id=$1",[campaign.rows[0]!.id]);
    assert.equal(campaignState.rows[0]?.status,"draft");
  } finally { await app?.close(); await db.close(); }
});
