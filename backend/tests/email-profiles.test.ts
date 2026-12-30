import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
const hex=()=>randomBytes(32).toString("hex");
Object.assign(process.env,{
  NODE_ENV:"test",CONTENTFLOW_USE_HOSTED_DATABASE:"false", DATABASE_URL:"postgres://unused:unused@127.0.0.1:1/unused",
  JWT_ACCESS_SECRET:hex(),JWT_REFRESH_SECRET:hex(),SESSION_SECRET:hex(),COOKIE_SECRET:hex(),ENCRYPTION_KEY:hex(),
  REVALIDATE_SECRET:hex(),TOKEN_ENCRYPTION_KEY:hex(),NEXT_PUBLIC_SITE_URL:"https://cms.example.test",
  GOOGLE_SEARCH_CONSOLE_API_ENABLED:"false",GA4_API_ENABLED:"false",GOOGLE_ADSENSE_API_ENABLED:"false",
  GOOGLE_AD_MANAGER_API_ENABLED:"false",GOOGLE_RECAPTCHA_API_ENABLED:"false"
});
delete process.env.CONTENTFLOW_EMAIL_OAUTH_ORIGIN;
const p=await import("../src/utils/email-profiles.js");
const {signAccessToken,decryptSecret}=await import("../src/utils/crypto.js");
const {pool}=await import("../src/db/pool.js");
const {emailProviderRoutes}=await import("../src/routes/email-providers.js");
const {verifyResendDeliverySignature}=await import("../src/routes/resend-delivery.js");
test("provider inputs use the preset hosts, scopes, and transport settings",()=>{
  assert.equal(p.isProviderId("__proto__"),false);
  assert.equal(p.isProviderId("constructor"),false);
  const base=p.combineProfile("sendgrid",{host:"unexpected.example.test",username:"wrong",port:587,password:"dummy",fromEmail:"test@example.test"});
  assert.equal(base.host,"smtp.sendgrid.net");
  assert.equal(base.username,"apikey");
  assert.equal(p.combineProfile("amazon-ses",{region:"eu-west-1"}).host,"email-smtp.eu-west-1.amazonaws.com");
  assert.throws(()=>p.combineProfile("zoho-mail",{region:"custom",host:"smtppro.zoho.eu.example.test"}));
  assert.throws(()=>p.combineProfile("amazon-ses",{port:2525}));
  assert.throws(()=>p.combineProfile("outlook",{transport:"smtp"}));
  assert.throws(()=>p.combineProfile("other",{host:"127.0.0.1"}));
  assert.throws(()=>p.combineProfile("other",{username:"a\r\nb"}));
  assert.throws(()=>p.combineProfile("other",{enabled:true}));
});
test("frontend and backend expose the same seven providers in the requested groups", async () => {
  const {smtpProviderCatalog} = await import("../../components/admin/smtp-provider-catalog.js");
  const expected = ["resend","sendgrid","amazon-ses","gmail","outlook","zoho-mail","other"];
  assert.deepEqual(smtpProviderCatalog.map(provider => provider.id), expected);
  assert.deepEqual(smtpProviderCatalog.map(provider => provider.name), ["Resend","Twilio SendGrid","Amazon SES","Gmail / Google","Microsoft 365 / Outlook","Zoho Mail","Other"]);
  assert.deepEqual(smtpProviderCatalog.map(provider => provider.group), ["Transactional","Transactional","Transactional","Mailbox","Mailbox","Mailbox","Generic"]);
  for (const id of expected) assert.equal(p.isProviderId(id), true);
  assert.equal(p.isProviderId("retired-provider"), false);
});

test("retired saved profiles cannot break retained credentials or reactivate an unsupported sender", () => {
  const profile=p.combineProfile("sendgrid",{password:"fixture-only-secret",fromEmail:"fixture@example.test"});
  const stored={profiles:{sendgrid:profile,"retired-provider":{malformed:"ignored retired data"}},active:{id:"sendgrid",profile}};
  const retained=p.parseEmailProfileState(stored);
  assert.deepEqual(retained,{profiles:{sendgrid:profile},active:{id:"sendgrid",profile}});
  assert.equal(profile.password,"fixture-only-secret");
  const disabled=p.parseEmailProfileState({...stored,active:{id:"retired-provider",profile}});
  assert.deepEqual(disabled.profiles,{sendgrid:profile});
  assert.equal(disabled.active,null,"Explicitly disabled, even when legacy SMTP is configured");
  assert.throws(()=>p.parseEmailProfileState({profiles:{sendgrid:{malformed:true}}}));
});

test("saved secret is not reused if trust boundary or account changes",()=>{
  const old=p.combineProfile("other",{host:"mail.example.test",port:587,username:"one",password:hex(),fromEmail:"from@example.test"});
  assert.ok(old.password);
  assert.equal(p.combineProfile("other",{fromName:"New name"},old).password,old.password);
  for(const edit of [{host:"new.example.test"},{port:465},{username:"two"},{clearPassword:true}]) {
    const n=p.combineProfile("other",edit,old);
    assert.equal(n.password,"");assert.notEqual(n.rev,old.rev);
    assert.equal(n.verified,false);assert.equal(n.testAccepted,false);
  }
});
test("profile routes are admin-only, reject cross-origin mutation, mask secrets and require verification for activation",async t=>{
  const app=Fastify();
  await app.register(cookie);
  await app.register(emailProviderRoutes);
  let encrypted:string|undefined;
  const accounts:Record<string,{email:string,role:string,name:string}>={
    "1":{email:"lab-admin@example.test",role:"admin",name:"Lab"},
    "2":{email:"lab-editor@example.test",role:"editor",name:"Editor"}
  };
  t.mock.method(pool,"query",async(sql:string,args:unknown[]=[])=>{
    if(sql.includes("FROM users")) {
      const a=accounts[String(args[0])];
      return {rowCount:a?1:0,rows:a?[a]:[]};
    }
    if(sql.startsWith("SELECT value")) return {rowCount:encrypted&&args[0]==="contentflow_email_profiles"?1:0,rows:encrypted&&args[0]==="contentflow_email_profiles"?[{value:encrypted}]:[]};
    if(sql.startsWith("INSERT INTO settings") && !encrypted) { encrypted=JSON.parse(String(args[1]));return {rowCount:1,rows:[]}; }
    if(sql.startsWith("UPDATE settings") && JSON.parse(String(args[2]))===encrypted) { encrypted=JSON.parse(String(args[1]));return {rowCount:1,rows:[]}; }
    throw new Error("Unexpected fixture query");
  });
  const token=await signAccessToken({sub:"1",...accounts["1"]!});
  const editor=await signAccessToken({sub:"2",...accounts["2"]!});
  const url="/api/admin/settings/smtp/providers";
  const secret="test-secret-"+hex();
  try {
    assert.equal((await app.inject({url})).statusCode,401);
    assert.equal((await app.inject({url,headers:{authorization:"Bearer "+editor}})).statusCode,403);
    const headers={authorization:"Bearer "+token};
    const catalog=await app.inject({url,headers});
    assert.equal(catalog.statusCode,200); assert.deepEqual(catalog.json().providers.map((provider: {id: string}) => provider.id),["resend","sendgrid","amazon-ses","gmail","outlook","zoho-mail","other"]);
    assert.equal(catalog.json().activeProvider,null);
    assert.equal((await app.inject({url:url+"/__proto__",headers})).statusCode,404);
    const endpoint=url+"/other";
    const payload={host:"mail.example.test",port:587,username:"fixture",password:secret,fromEmail:"fixture@example.test"};
    assert.equal((await app.inject({method:"PUT",url:endpoint,payload,headers:{...headers,origin:"https://other.example.test"}})).statusCode,403);
    const saved=await app.inject({method:"PUT",url:endpoint,payload,headers});
    assert.equal(saved.statusCode,200);
    assert.equal(saved.json().settings.hasPassword,true);
    assert.equal(saved.body.includes(secret),false);
    assert.ok(encrypted);assert.equal(encrypted.includes(secret),false);
    assert.ok(decryptSecret(encrypted).includes(secret));
    const read=await app.inject({url:endpoint,headers});
    assert.equal(read.statusCode,200);assert.equal(read.json().testRecipient,"lab-admin@example.test");
    assert.equal(read.json().settings.verified,false);assert.equal(read.body.includes(secret),false);
    assert.equal((await app.inject({method:"POST",url:endpoint+"/activate",headers})).statusCode,400);
    assert.equal((await app.inject({method:"POST",url:endpoint+"/test",headers})).statusCode,400);
  } finally { await app.close(); }
});
test("Resend HTTPS preserves one recipient, no redirects, tagged idempotency and safe error status",async()=>{
  const id=randomUUID();const key="contentflow-email-"+id;
  const m={recipient:"admin@example.test",subject:"Example",text:"No private data",idempotencyKey:key};
  const profile={fromEmail:"test@example.test",fromName:"CMS",password:"re_mock_key"};
  const good=async (url:string|URL|Request,init?:RequestInit)=>{
    assert.equal(url,"https://api.resend.com/emails");
    assert.equal(init?.redirect,"error");
    const h=new Headers(init?.headers);
    assert.equal(h.get("idempotency-key"),key);
    assert.deepEqual(JSON.parse(String(init?.body)).to,[m.recipient]);
    assert.deepEqual(JSON.parse(String(init?.body)).tags,[{name:"contentflow_id",value:id}]);
    return Response.json({id});
  };
  assert.deepEqual(await p.sendResendMail(profile,m,good as typeof fetch),{status:"accepted",provider:"resend",messageId:id});
  const status=(n:number)=>(async()=>new Response(null,{status:n})) as typeof fetch;
  assert.equal((await p.sendResendMail(profile,m,status(429))).status,"temporary");
  assert.equal((await p.sendResendMail(profile,m,status(403))).status,"permanent");
  assert.equal((await p.sendResendMail(profile,m,status(503))).status,"unknown");
});
test("Resend webhook HMAC requires exact raw body and five-minute timestamp window",()=>{
  const key=randomBytes(32),secret="whsec_"+key.toString("base64"), now=1829000011;
  const h={"svix-id":"msg_test","svix-timestamp":String(now),"svix-signature":""};
  const b=Buffer.from('{"type": "email.delivered"}');
  h["svix-signature"]="v1,"+createHmac("sha256",key).update("msg_test."+now+".").update(b).digest("base64");
  assert.equal(verifyResendDeliverySignature(h,b,secret,now),true);
  assert.equal(verifyResendDeliverySignature(h,b,secret,now+301),false);
  assert.equal(verifyResendDeliverySignature(h,Buffer.from('{"type":"email.delivered"}'),secret,now),false);
  assert.equal(verifyResendDeliverySignature({...h,"svix-id":"msg_other"},b,secret,now),false);
});
