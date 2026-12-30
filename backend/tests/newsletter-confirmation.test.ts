import assert from "node:assert/strict";
import {createHash,randomBytes} from "node:crypto";
import test from "node:test";

const hex = ()=>randomBytes(32).toString("hex");
const origin="https://contentflow.example.test";
Object.assign(process.env,{
  NODE_ENV:"test",CONTENTFLOW_USE_HOSTED_DATABASE:"false",DATABASE_URL:"postgres://unused:unused@127.0.0.1:1/unused",
  JWT_ACCESS_SECRET:hex(),JWT_REFRESH_SECRET:hex(),SESSION_SECRET:hex(),COOKIE_SECRET:hex(),ENCRYPTION_KEY:hex(),
  REVALIDATE_SECRET:hex(),TOKEN_ENCRYPTION_KEY:hex(),REDIS_URL:"redis://127.0.0.1:1",
  NEXT_PUBLIC_SITE_URL:origin,CONTENTFLOW_NEWSLETTER_DOUBLE_OPT_IN:"true",
  GOOGLE_SEARCH_CONSOLE_API_ENABLED:"false",GA4_API_ENABLED:"false",GOOGLE_ADSENSE_API_ENABLED:"false",
  GOOGLE_AD_MANAGER_API_ENABLED:"false",GOOGLE_RECAPTCHA_API_ENABLED:"false"
});
const n=await import("../src/utils/newsletter-confirmation.js");
const subscribe="/api/newsletter/subscribe";

test("Newsletter confirmation uses a URL fragment and requires an intentional click",()=>{
  const token=randomBytes(32).toString("base64url");
  const link=new URL(n.newsletterConfirmationLink(origin,token));
  assert.equal(link.origin,origin);
  assert.equal(link.pathname,n.newsletterConfirmRoute);
  assert.equal(link.search,"");
  assert.equal(link.hash,"#token="+token);
  const page=n.newsletterConfirmationPage("unsafe-test-fixture-only");
  assert.match(page,/history\.replaceState/);
  assert.match(page,/button\.addEventListener\("click"/);
  assert.match(page,/method:"POST"/);
  assert.doesNotMatch(page,/<script[^>]*src=|<iframe/);
  assert.ok(!page.includes(token));
});

test("Newsletter public routes keep a subscription pending until valid one-use POST; active and suppressed rows are untouched",async t=>{
  const [{default:Fastify},{publicRoutes},{pool},{decryptSecret,encryptSecret}]=await Promise.all([
    import("fastify"),import("../src/routes/public.js"),import("../src/db/pool.js"),import("../src/utils/crypto.js")
  ]);
  type Existing={status:string;groupName:string};
  const users=new Map<string,Existing>([
    ["active@example.test",{status:"active",groupName:"Existing"}],
    ["suppressed@example.test",{status:"unsubscribed",groupName:"Existing"}]
  ]);
  const pending=new Map<string,unknown[]>();
  const messages:Array<{ recipient:string;text:string }>=[];
  let ready=true;
  let installed=true;
  let requestCount=0;
  const fake=(enabled:boolean)=>({enabled,host:"smtp.example.test",port:587,username:"fixture",password:"fixture",fromEmail:"no-reply@example.test",fromName:"Fixture"});
  async function db(sql:string,args:unknown[]=[]){
    requestCount++;
    const empty={rows:[],rowCount:0};
    if (sql.startsWith("SELECT to_regclass")) return {rows:[{installed}],rowCount:1};
    if (sql.includes("FROM settings")) {
      // Read both the profile record (not present) and the existing sender fallback (fixture-only).
      return args.includes("contact_smtp_config")?{rows:[{value:encryptSecret(JSON.stringify(fake(ready)))}],rowCount:1}:empty;
    }
    if (sql.includes("INSERT INTO cms_newsletter_confirmations")){
      const key=String(args[0]);
      if (users.has(String(args[4]))||pending.has(key)) return empty;
      pending.set(key,args);
      return {rows:[{email_key:key}],rowCount:1};
    }
    if (sql.includes("INSERT INTO site_email_outbox")){
      assert.equal(args[2],"newsletter_confirm");
      assert.equal(args[1],null);
      assert.ok(args[4] instanceof Date);
      messages.push(JSON.parse(decryptSecret(String(args[3]))));
      return empty;
    }
    if (sql.includes("RETURNING claim.payload")){
      for (const [key,row] of pending){
        if(row[1]===args[0] && row[2] && row[3] instanceof Date && row[3].valueOf()>Date.now()){
          const payload=row[2];
          row[2]="";
          return {rows:[{payload}],rowCount:1};
        }
      }
      return empty;
    }
    if (sql.includes("INSERT INTO subscribers")) {
      const email=String(args[0]);
      if(!users.has(email)) users.set(email,{status:"active",groupName:String(args[1])});
      return empty;
    }
    if (/^(BEGIN|COMMIT|ROLLBACK|DELETE FROM cms_newsletter_confirmations)/.test(sql)) return empty;
    assert.fail("Unexpected SQL");
  }
  t.mock.method(pool,"query",db);
  t.mock.method(pool,"connect",async()=>({query:db,release(){}}));
  const app=Fastify({logger:false});
  t.after(async()=>{await app.close();});
  await app.register(publicRoutes,{recaptcha:{allow:async()=>true} as unknown as Parameters<typeof publicRoutes>[1]["recaptcha"]});
  const request = (email:string) => app.inject({method:"POST",url:subscribe,payload:{email,group_name:"Articles"}});
  const confirm=(token:string,requestOrigin=origin)=>app.inject({method:"POST",url:n.newsletterConfirmRoute,headers:{origin:requestOrigin},payload:{token}});
  installed=false;
  assert.equal((await request("reader@example.test")).statusCode,503);
  installed=true;
  ready=false;
  assert.equal((await request("reader@example.test")).statusCode,503);
  ready=true;
  const first=await request("Reader@example.test");
  assert.equal(first.statusCode,202);
  const duplicate=await request("reader@example.test");
  const old=await request("active@example.test");
  const suppressed=await request("suppressed@example.test");
  assert.deepEqual(duplicate.json(),first.json());
  assert.deepEqual(old.json(),first.json());
  assert.deepEqual(suppressed.json(),first.json());
  assert.equal(messages.length,1);
  assert.equal(users.has("reader@example.test"),false);
  const sent=messages[0]!;
  assert.equal(sent.recipient,"reader@example.test");
  const token=sent.text.match(/#token=([a-zA-Z0-9_-]{43})/)?.[1];
  assert.ok(token);
  const stored=[...pending.values()][0]!;
  assert.equal(stored[1],createHash("sha256").update(token).digest("hex"));
  assert.ok(!JSON.stringify(stored).includes(token));
  assert.ok(!String(stored[2]).includes("reader@example.test"));
  const beforeGet=requestCount;
  const page=await app.inject({method:"GET",url:n.newsletterConfirmRoute});
  assert.equal(page.statusCode,200);
  assert.match(String(page.headers["content-security-policy"]),/default-src 'none'/);
  assert.equal(page.headers["referrer-policy"],"no-referrer");
  assert.equal(requestCount,beforeGet);
  assert.equal((await confirm(token,"https://other.example.test")).statusCode,403);
  assert.equal((await confirm("invalid")).statusCode,400);
  assert.equal((await confirm(token)).statusCode,200);
  assert.equal((await confirm(token)).statusCode,410);
  assert.deepEqual(users.get("reader@example.test"),{status:"active",groupName:"Articles"});
  assert.deepEqual(users.get("suppressed@example.test"),{status:"unsubscribed",groupName:"Existing"});
  assert.deepEqual(users.get("active@example.test"),{status:"active",groupName:"Existing"});
  const expiry=await request("expiry@example.test");
  assert.equal(expiry.statusCode,202);
  const expired=messages[1]?.text.match(/#token=([a-zA-Z0-9_-]{43})/)?.[1];
  assert.ok(expired);
  const expiredRow=[...pending.values()].find(row=>row[4]==="expiry@example.test")!;
  expiredRow[3]=new Date(Date.now()-1000);
  assert.equal((await confirm(expired)).statusCode,410);
  assert.equal(users.has("expiry@example.test"),false);
  process.env.CONTENTFLOW_NEWSLETTER_DOUBLE_OPT_IN="false";
  assert.equal((await app.inject({method:"GET",url:n.newsletterConfirmRoute})).statusCode,404);
  assert.equal((await request("legacy@example.test")).statusCode,201);
  assert.equal(users.get("legacy@example.test")?.status,"active");
});
