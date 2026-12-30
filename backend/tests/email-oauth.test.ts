import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
const hex = () => randomBytes(32).toString("hex");
Object.assign(process.env,{
  NODE_ENV:"test",CONTENTFLOW_USE_HOSTED_DATABASE:"false",DATABASE_URL:"postgres://unused:unused@127.0.0.1:1/unused",
  JWT_ACCESS_SECRET:hex(),JWT_REFRESH_SECRET:hex(),SESSION_SECRET:hex(),COOKIE_SECRET:hex(),ENCRYPTION_KEY:hex(),
  REVALIDATE_SECRET:hex(),TOKEN_ENCRYPTION_KEY:hex(),
  NEXT_PUBLIC_SITE_URL:"https://cms.example.test",CONTENTFLOW_EMAIL_OAUTH_ORIGIN:"https://cms.example.test",
  GOOGLE_SEARCH_CONSOLE_API_ENABLED:"false",GA4_API_ENABLED:"false",GOOGLE_ADSENSE_API_ENABLED:"false",
  GOOGLE_AD_MANAGER_API_ENABLED:"false",GOOGLE_RECAPTCHA_API_ENABLED:"false"
});
const o = await import("../src/utils/email-oauth.js");
const origin = "https://cms.example.test";
const gmailEnv = {
  CONTENTFLOW_EMAIL_OAUTH_ORIGIN:origin,
  CONTENTFLOW_GMAIL_OAUTH_CLIENT_ID:"mock-id.apps.googleusercontent.com",
  CONTENTFLOW_GMAIL_OAUTH_CLIENT_SECRET:"mock-secret-not-a-live-secret"
};
const msEnv = {
  CONTENTFLOW_EMAIL_OAUTH_ORIGIN:origin,
  CONTENTFLOW_OUTLOOK_OAUTH_CLIENT_ID:"123e4567-e89b-12d3-a456-426614174000",
  CONTENTFLOW_OUTLOOK_OAUTH_CLIENT_SECRET:"another-mock-secret"
};
const gmail = o.emailOAuthConfig("gmail",gmailEnv,origin,true)!;
const outlook = o.emailOAuthConfig("outlook",msEnv,origin,true)!;

test("OAuth configuration uses canonical callback and fixed provider-specific endpoints",()=>{
  assert.equal(gmail.redirectUri,origin+"/api/admin/settings/smtp/oauth/gmail/callback");
  assert.equal(outlook.redirectUri,origin+"/api/admin/settings/smtp/oauth/outlook/callback");
  assert.equal(o.emailOAuthConfig("outlook",{...msEnv,CONTENTFLOW_OUTLOOK_OAUTH_TENANT:"common/token?other=1"},origin,true),undefined);
  for (const bad of ["http://cms.example.test","https://other.example.test","https://cms.example.test/wrong","https://cms.example.test/?q=1","https://me@cms.example.test"]) {
    assert.equal(o.emailOAuthConfig("gmail",{...gmailEnv,CONTENTFLOW_EMAIL_OAUTH_ORIGIN:bad},origin,true),undefined);
  }
  assert.equal(o.emailOAuthConfig("gmail",{...gmailEnv,CONTENTFLOW_EMAIL_OAUTH_ORIGIN:"http://localhost:3000"},"http://localhost:3000",true),undefined);
  assert.ok(o.emailOAuthConfig("gmail",{...gmailEnv,CONTENTFLOW_EMAIL_OAUTH_ORIGIN:"http://localhost:3000"},"http://localhost:3000",false));
});
test("OAuth auth URL includes state and S256 challenge but no verifier or secret",()=>{
  const state="state", verifier="proof-"+hex();
  for (const config of [gmail,outlook]) {
    const auth = new URL(o.emailOAuthAuthorizationUrl(config,state,verifier));
    assert.equal(auth.searchParams.get("state"),state);
    assert.equal(auth.searchParams.get("code_challenge_method"),"S256");
    assert.equal(auth.searchParams.get("code_challenge")?.length,43);
    assert.equal(auth.searchParams.get("redirect_uri"),config.redirectUri);
    assert.equal(auth.searchParams.get("scope"),config.scope);
    assert.ok(!auth.href.includes(verifier));
    assert.ok(!auth.href.includes(config.clientSecret));
  }
});
test("OAuth token exchange sends proof and demands a granted send scope and refresh token",async ()=>{
  const verifier="example-verifier";
  const expectedScope = "https://www.googleapis.com/auth/gmail.send";
  const mock = (scope=expectedScope,refresh="fixture-refresh-token"):typeof fetch => async (input,options)=>{
    assert.equal(input,"https://oauth2.googleapis.com/token");
    assert.equal(options?.redirect,"error");
    const data=options?.body as URLSearchParams;
    assert.equal(data.get("code_verifier"),verifier);
    assert.equal(data.get("grant_type"),"authorization_code");
    assert.equal(data.get("redirect_uri"),gmail.redirectUri);
    return Response.json({token_type:"Bearer",scope,expires_in:3600,access_token:"fixture-access-token",...(refresh?{refresh_token:refresh}:{})});
  };
  const result=await o.requestEmailOAuthToken(gmail,{code:"fixture-code",verifier},mock());
  assert.equal(result.refreshToken,"fixture-refresh-token");
  await assert.rejects(o.requestEmailOAuthToken(gmail,{code:"fixture-code",verifier},mock("openid email")));
  await assert.rejects(o.requestEmailOAuthToken(gmail,{code:"fixture-code",verifier},mock(expectedScope+" https://mail.google.com/")));
  await assert.rejects(o.requestEmailOAuthToken(gmail,{code:"fixture-code",verifier},mock(expectedScope,"")));
});
test("Microsoft refresh uses the fixed tenant and persists a rotating refresh token",async ()=>{
  const result=await o.requestEmailOAuthToken(outlook,{refreshToken:"old-refresh"},async (input,options)=>{
    assert.equal(input,"https://login.microsoftonline.com/common/oauth2/v2.0/token");
    const data=options?.body as URLSearchParams;
    assert.equal(data.get("scope"),outlook.scope);
    assert.equal(data.get("refresh_token"),"old-refresh");
    assert.equal(data.get("grant_type"),"refresh_token");
    return Response.json({token_type:"Bearer",scope:"Mail.Send",expires_in:3600,access_token:"fixture-access-token",refresh_token:"new-refresh"});
  });
  assert.equal(result.refreshToken,"new-refresh");
});
const message={recipient:"reader@example.test",fromEmail:"sender@example.test",replyTo:"reply@example.test",subject:"Example\r\nBcc: ignored",text:"Test message",fromName:"Example Sender"};
test("Gmail requests one recipient, RFC MIME, and never turns a subject into a header",async ()=>{
  const result=await o.sendEmailOAuthApi("gmail","sender-token",message,async (input,options)=>{
    assert.equal(input,"https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
    assert.equal(options?.redirect,"error");
    assert.equal(new Headers(options?.headers).get("authorization"),"Bearer sender-token");
    const mime=Buffer.from(JSON.parse(String(options?.body)).raw,"base64url").toString();
    assert.match(mime,/To: <reader@example\.test>/);
    assert.match(mime,/Reply-To: <reply@example\.test>/);
    assert.ok(!mime.includes("\r\nBcc:"));
    assert.match(mime,/\r\n\r\nVGVzdCBtZXNzYWdl\r\n$/);
    return Response.json({id:"fixture-message-id"});
  });
  assert.deepEqual(result,{status:"accepted",provider:"gmail",messageId:"fixture-message-id"});
});
test("Graph accepts 202 without claiming delivery; timeouts and 5xx after dispatch are ambiguous",async ()=>{
  const result=await o.sendEmailOAuthApi("outlook","sender-token",message,async (input,options)=>{
    assert.equal(input,"https://graph.microsoft.com/v1.0/me/sendMail");
    const b=JSON.parse(String(options?.body));
    assert.deepEqual(b.message.toRecipients,[{emailAddress:{address:message.recipient}}]);
    assert.deepEqual(b.message.from,{emailAddress:{address:message.fromEmail}});
    assert.equal(b.message.subject,"Example  Bcc: ignored");
    return new Response(null,{status:202});
  });
  assert.equal(result.status,"accepted");
  assert.equal((await o.sendEmailOAuthApi("outlook","sender-token",message,async()=>{throw new Error("socket reset");})).status,"unknown");
  assert.equal((await o.sendEmailOAuthApi("gmail","sender-token",message,async()=>new Response(null,{status:502}))).status,"unknown");
  assert.equal((await o.sendEmailOAuthApi("gmail","sender-token",message,async()=>new Response(null,{status:429}))).status,"temporary");
  assert.equal((await o.sendEmailOAuthApi("gmail","sender-token",{...message,recipient:"x@example.test\r\nBcc: y@example.test"},async()=>{assert.fail("unsafe e-mail");})).status,"permanent");
});

test("OAuth admin route flow binds origin, browser and administrator; state can only be consumed once",async t=>{
  Object.assign(process.env,gmailEnv);
  const [{default:Fastify},{default:cookie},{emailOAuthRoutes},{pool},{signAccessToken}] = await Promise.all([
    import("fastify"),import("@fastify/cookie"),import("../src/routes/email-oauth.js"),
    import("../src/db/pool.js"),import("../src/utils/crypto.js")
  ]);
  const stored = new Map<string,unknown[]>();
  let connected:unknown[]|undefined;
  let providerRequests=0;
  async function db(sql:string,values:unknown[]=[]){
    const empty={rows:[],rowCount:0};
    if (sql.includes("FROM users")) return {rows:[{name:"Tester",email:"admin@example.test",role:values[0]==="3"?"editor":"admin"}],rowCount:1};
    if (sql.includes("INSERT INTO cms_email_oauth_states")) { stored.set(String(values[1]),values); return empty; }
    if (sql.includes("RETURNING verifier")) {
      const row=stored.get(String(values[1]));
      if (!row || values.some((v,i)=>v!==row[i])) return empty;
      stored.delete(String(values[1]));
      return {rows:[{verifier:row[5]}],rowCount:1};
    }
    if (sql.includes("INSERT INTO cms_email_oauth_connections")) { connected=values; return empty; }
    if (sql.includes("SELECT revision")) return connected ? {rows:[{revision:connected[1]}],rowCount:1} : empty;
    if (sql.includes("DELETE FROM cms_email_oauth_connections")) { connected=undefined; return empty; }
    if (/^(BEGIN|ROLLBACK|COMMIT|SELECT pg_advisory|DELETE FROM cms_email_oauth_states)/.test(sql)) return empty;
    assert.fail("Unexpected query");
  }
  t.mock.method(pool,"query",db);
  t.mock.method(pool,"connect",async()=>({query:db,release(){}}));
  t.mock.method(globalThis,"fetch",async (input,options)=>{
    assert.equal(input,"https://oauth2.googleapis.com/token");
    const body=options?.body as URLSearchParams;
    assert.equal(body.get("code"),"mock-code");
    assert.match(body.get("code_verifier")??"",o.oauthOpaque);
    providerRequests++;
    return Response.json({token_type:"Bearer",scope:"https://www.googleapis.com/auth/gmail.send",expires_in:3600,
      access_token:"temporary-credential-must-not-leak",refresh_token:"refresh-credential-must-not-leak"});
  });
  const app=Fastify({logger:false});
  t.after(async()=>{await app.close();});
  await app.register(cookie);
  await app.register(emailOAuthRoutes);
  const user = async (sub:string,role:string,name="Tester")=>"cf_access_token="+await signAccessToken({sub,role,name,email:"admin@example.test"});
  const admin=await user("1","admin"), other=await user("2","admin"), editor=await user("3","editor");
  const path="/api/admin/settings/smtp/oauth/gmail";
  assert.equal((await app.inject({method:"POST",url:path+"/start",headers:{origin}})).statusCode,401);
  assert.equal((await app.inject({method:"POST",url:path+"/start",headers:{origin,cookie:editor}})).statusCode,403);
  assert.equal((await app.inject({method:"POST",url:path+"/start",headers:{origin:"https://wrong.example.test",cookie:admin}})).statusCode,403);
  const kickoff=await app.inject({method:"POST",url:path+"/start",headers:{origin,cookie:admin}});
  assert.equal(kickoff.statusCode,200);
  assert.match(String(kickoff.headers["set-cookie"]),/HttpOnly; Secure; SameSite=Lax/);
  const state=new URL(kickoff.json().authorizationUrl).searchParams.get("state");
  const proof=String(kickoff.headers["set-cookie"]).split(";")[0];
  const callback=path+"/callback?code=mock-code&state="+state;
  const wrongBrowser=await app.inject({method:"GET",url:callback,headers:{cookie:admin}});
  assert.equal(wrongBrowser.headers.location,origin+"/admin/setting/smtp/gmail?oauth=failed");
  const wrongUser=await app.inject({method:"GET",url:callback,headers:{cookie:other+"; "+proof}});
  assert.equal(wrongUser.headers.location,origin+"/admin/setting/smtp/gmail?oauth=failed");
  const anotherSession=await user("1","admin","Other session");
  assert.equal((await app.inject({method:"GET",url:callback,headers:{cookie:anotherSession+"; "+proof}})).headers.location,origin+"/admin/setting/smtp/gmail?oauth=failed");
  assert.equal(providerRequests,0);
  const accept=await app.inject({method:"GET",url:callback,headers:{cookie:admin+"; "+proof}});
  assert.equal(accept.statusCode,303);
  assert.equal(accept.headers.location,origin+"/admin/setting/smtp/gmail?oauth=connected");
  assert.equal(accept.headers["referrer-policy"],"no-referrer");
  assert.equal(providerRequests,1);
  assert.ok(connected && !String(connected[3]).includes("must-not-leak"));
  assert.deepEqual((await app.inject({method:"GET",url:path+"/status",headers:{cookie:admin}})).json(),{available:true,connected:true});
  assert.equal((await app.inject({method:"GET",url:callback,headers:{cookie:admin+"; "+proof}})).headers.location,origin+"/admin/setting/smtp/gmail?oauth=failed");
  assert.equal(providerRequests,1);
  assert.equal((await app.inject({method:"POST",url:path+"/disconnect",headers:{cookie:admin,origin:"https://wrong.example.test"}})).statusCode,403);
  assert.deepEqual((await app.inject({method:"POST",url:path+"/disconnect",headers:{cookie:admin,origin}})).json(),{connected:false});
  assert.deepEqual((await app.inject({method:"GET",url:path+"/status",headers:{cookie:admin}})).json(),{available:true,connected:false});
});
