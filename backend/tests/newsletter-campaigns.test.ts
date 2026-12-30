import assert from "node:assert/strict";
import test from "node:test";
import {randomUUID} from "node:crypto";
import {Client} from "pg";
import dotenv from "dotenv";
dotenv.config({path:new URL("../.env",import.meta.url).pathname.replace(/^\/(?=[A-Za-z]:)/,"")});
const base=new URL(process.env.DATABASE_URL??"postgresql://fixture:fixture@127.0.0.1:1/postgres");
const local=process.env.CONTENTFLOW_TEST_LOCAL_FIXTURES==="1"&&["localhost","127.0.0.1","[::1]"].includes(base.hostname);
test("newsletter campaign delivery, consent, single tests, real queue states and unsubscribe (isolated PostgreSQL)",{skip:!local,timeout:90000},async()=>{
  // URL(path, base) loses credentials on non-special postgres URLs: preserve connection fields.
  const admin=new URL(base);admin.pathname="/postgres";
  const db=new Client({connectionString:admin.toString()});
  await db.connect();
  const name="cf_newsletter_test_"+randomUUID().replace(/-/g,"").slice(0,16);
  let created=false;
  try{
    await db.query('CREATE DATABASE "'+name+'"');created=true;
    base.pathname="/"+name;process.env.DATABASE_URL=base.toString();
    process.env.NODE_ENV="test";process.env.NEXT_PUBLIC_SITE_URL="https://newsletter.example.test";process.env.REDIS_URL="redis://127.0.0.1:1";
    process.env.CONTENTFLOW_NEWSLETTER_DOUBLE_OPT_IN="false";
    const {runMigrations}=await import("../src/db/migrate.js");
    const {pool}=await import("../src/db/pool.js");
    const {signAccessToken,encryptSecret}=await import("../src/utils/crypto.js");
    const {adminRoutes}=await import("../src/routes/admin.js");
    const {publicRoutes}=await import("../src/routes/public.js");
    const {registerSecurityCoverage}=await import("../src/plugins/security-coverage.js");
    const {campaignMessage,unsubscribeToken,drainNewsletterCampaigns}=await import("../src/utils/newsletter-campaigns.js");
    const {default:Fastify}=await import("fastify");const {default:cookie}=await import("@fastify/cookie");
    const received:Array<{recipient:string;subject:string;html?:string;idempotencyKey?:string}>=[];
    let next:"accepted"|"temporary"|"permanent"|"unknown"="accepted";
    const sender:typeof import("../src/utils/email-profiles.js").sendActiveSiteEmail=async message=>{
      received.push(message);return {status:next,provider:"fixture",messageId:"fixture-"+received.length};
    };
    const app=Fastify();await app.register(cookie);registerSecurityCoverage(app);
    await app.register(adminRoutes,{newsletterSender:sender});
    await app.register(publicRoutes,{recaptcha:{allow:async()=>true} as unknown as Parameters<typeof publicRoutes>[1]["recaptcha"]});
    try{
      await runMigrations();
      const user=(await pool.query("INSERT INTO users(name,email,password_hash,role,status) VALUES('Fixture','admin@example.test','unused','admin','active') RETURNING id")).rows[0];
      const editor=(await pool.query("INSERT INTO users(name,email,password_hash,role,status) VALUES('Fixture','editor@example.test','unused','editor','active') RETURNING id")).rows[0];
      const token=await signAccessToken({sub:String(user.id),name:"Fixture",email:"admin@example.test",role:"admin"});
      const editorToken=await signAccessToken({sub:String(editor.id),name:"Fixture",email:"editor@example.test",role:"editor"});
      const profile={host:"smtp.example.test",port:587,username:"fixture",password:"fixture-only-password",fromEmail:"sender@example.test",fromName:"Fixture",region:"default",transport:"smtp",rev:"fixture",verified:true,testAccepted:true,oauthRevision:null};
      await pool.query("INSERT INTO settings(key,value,is_encrypted) VALUES('contentflow_email_profiles',$1::jsonb,true)",[JSON.stringify(encryptSecret(JSON.stringify({profiles:{other:profile},active:{id:"other",profile}})))]);
      const req=(method:"GET"|"POST"|"DELETE"|"PATCH",path:string,payload?:unknown,bearer=token)=>app.inject({method,url:path,headers:{authorization:"Bearer "+bearer},...(payload===undefined?{}:{payload:payload as object})});
      const signup=(email:string)=>app.inject({method:"POST",url:"/api/newsletter/subscribe",payload:{email}});
      for(const address of ["reader@example.test","second@example.test"]){assert.equal((await signup(address)).statusCode,201);}
      await pool.query("INSERT INTO subscribers(email,status) VALUES('unconsented@example.test','active'),('suppressed@example.test','unsubscribed')");
      assert.equal((await signup("suppressed@example.test")).statusCode,201);
      const c=await req("POST","/api/admin/newsletter/campaigns",{subject:"Fixture campaign",template_name:"announcement",content_html:"<h2>News</h2><p>Example</p><script>alert(1)</script>"});
      assert.equal(c.statusCode,201,c.body);
      const id=c.json().campaign.id, path="/api/admin/newsletter/campaigns/"+id;
      assert.equal((await req("POST",path+"/send")).statusCode,409);
      assert.equal((await req("POST",path+"/test",{email:"unconsented@example.test"})).statusCode,409);
      assert.equal((await req("POST",path+"/send",{confirm:true,expectedRecipients:2},editorToken)).statusCode,403);
      assert.equal(received.length,0);
      const t=await req("POST",path+"/test",{email:"reader@example.test"});assert.equal(t.statusCode,200,t.body);
      assert.equal(t.json().status,"accepted");assert.equal(received.length,1);assert.equal(received[0]?.recipient,"reader@example.test");
      assert.match(received[0]!.subject,/^\[TEST\]/);assert.doesNotMatch(received[0]!.html??"",/<script/);
      assert.match(received[0]!.html??"",/unsubscribe#token=/);
      assert.equal((await pool.query("SELECT status FROM newsletter_campaigns WHERE id=$1",[id])).rows[0].status,"draft");
      assert.equal((await req("POST",path+"/test",{email:"reader@example.test"})).statusCode,409);
      assert.equal((await req("POST",path+"/send",{confirm:true,expectedRecipients:3})).statusCode,409);
      const queue=await req("POST",path+"/send",{confirm:true,expectedRecipients:2});assert.equal(queue.statusCode,202,queue.body);
      assert.equal(queue.json().queued,2);
      assert.equal((await req("POST",path+"/send",{confirm:true,expectedRecipients:2})).statusCode,409);
      const second=(await pool.query("SELECT id,email FROM subscribers WHERE email='second@example.test'")).rows[0];
      const unsub=await app.inject({method:"POST",url:"/api/newsletter/unsubscribe",headers:{origin:"https://newsletter.example.test"},payload:{token:unsubscribeToken(second.id,second.email)}});
      assert.equal(unsub.statusCode,200,unsub.body);
      const illegal=await app.inject({method:"POST",url:"/api/newsletter/unsubscribe",headers:{origin:"https://other.example.test"},payload:{token:unsubscribeToken(second.id,second.email)}});
      assert.equal(illegal.statusCode,400);
      next="temporary";
      const batch=await drainNewsletterCampaigns(sender,{campaignId:id},3);
      assert.equal(batch.deferred,1);assert.equal(batch.skipped,1);assert.equal(received.length,2);
      await pool.query("UPDATE newsletter_campaign_jobs SET next_attempt_at=now()-interval '1 second' WHERE campaign_id=$1 AND status='deferred'",[id]);
      next="accepted";
      const parallel=await Promise.all([drainNewsletterCampaigns(sender,{campaignId:id},1),drainNewsletterCampaigns(sender,{campaignId:id},1)]);
      assert.equal(parallel.reduce((total,r)=>total+r.accepted,0),1);assert.equal(received.length,3);
      assert.equal(received[1]!.idempotencyKey,received[2]!.idempotencyKey);
      const status=(await pool.query("SELECT status,recipient_count FROM newsletter_campaigns WHERE id=$1",[id])).rows[0];
      assert.equal(status.status,"partial");assert.equal(status.recipient_count,1);
      assert.equal((await req("DELETE",path)).statusCode,409);
      const list=await req("GET","/api/admin/newsletter/campaigns");assert.equal(list.statusCode,200);
      const campaign=list.json().items.find((x:{id:number})=>x.id===id);assert.equal(campaign.accepted,1);assert.equal(campaign.skipped,1);
      assert.equal(list.json().eligible,1);
      const msg=campaignMessage({subject:"x",content_html:'<img src="javascript:alert(1)" onerror="alert(1)"><a href="/blog">Blog</a>'},{id:second.id,email:second.email},false);
      assert.doesNotMatch(msg.html,/javascript:|onerror/);assert.match(msg.html,/https:\/\/newsletter\.example\.test\/blog/);
      // An ambiguous transport outcome is never automatically repeated.
      const another=await req("POST","/api/admin/newsletter/campaigns",{subject:"Ambiguous",content_html:"<p>Example</p>"});
      const secondId=another.json().campaign.id;
      assert.equal((await req("POST","/api/admin/newsletter/campaigns/"+secondId+"/send",{confirm:true,expectedRecipients:1})).statusCode,202);
      next="unknown";const amb=await drainNewsletterCampaigns(sender,{campaignId:secondId});assert.equal(amb.review,1);
      next="accepted";const noRetry=await drainNewsletterCampaigns(sender,{campaignId:secondId});assert.equal(noRetry.accepted,0);
      assert.equal((await pool.query("SELECT status FROM newsletter_campaigns WHERE id=$1",[secondId])).rows[0].status,"needs_review");
      assert.ok(received.every(x=>x.recipient==="reader@example.test"));
    }finally{await app.close();await pool.end();}
  }finally{
    if(created){await db.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()",[name]);await db.query('DROP DATABASE "'+name+'"');}
    await db.end();
  }
});
