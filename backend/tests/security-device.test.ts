import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify, { type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import { createHmac } from "node:crypto";

// Fixture-only backend variables; no DB or external network is used.
Object.assign(process.env, {
  NODE_ENV:"test", DATABASE_URL:"postgresql://fixture:fixture@127.0.0.1:1/fixture",
  CONTENTFLOW_USE_HOSTED_DATABASE:"false", NEXT_PUBLIC_SITE_URL:"http://127.0.0.1:1",
  JWT_ACCESS_SECRET:"security-device-test-access-secret", JWT_REFRESH_SECRET:"security-device-test-refresh-secret",
  COOKIE_SECRET:"security-device-test-cookie-secret", ENCRYPTION_KEY:"0".repeat(64),
  TOKEN_ENCRYPTION_KEY:"1".repeat(64), SESSION_SECRET:"security-device-fixture-only-session-secret",
  REVALIDATE_SECRET:"security-device-fixture-refresh-secret", GOOGLE_SEARCH_CONSOLE_API_ENABLED:"false",
  GA4_API_ENABLED:"false", GOOGLE_ADSENSE_API_ENABLED:"false", GOOGLE_AD_MANAGER_API_ENABLED:"false",
  GOOGLE_RECAPTCHA_API_ENABLED:"false", GOOGLE_REDIRECT_URI:""
});
const { env } = await import("../src/config/env.js");
const { collectSecurityDevice, prepareSecurityDevice, securityDeviceCookie } = await import("../src/utils/security-device.js");

const desktop = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/123.0.0.0 Safari/537.36 Edg/123.0.1.2";
const tablet = "Mozilla/5.0 (iPad; CPU OS 17_3 like Mac OS X) AppleWebKit/605.1.15 Version/17.3 Mobile/15E148 Safari/604.1";
const phone = "Mozilla/5.0 (Linux; Android 14; Phone) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36";
function request(ip: string, headers: Record<string,string> = {}, cookies: Record<string,string> = {}) {
  return { ip, headers, cookies } as unknown as FastifyRequest;
}

test("local desktop, mobile and tablet context is normalized and does not retain raw agent", () => {
  assert.deepEqual(collectSecurityDevice(request("::ffff:127.0.0.1", {"user-agent":desktop})), {
    ipAddress:"127.0.0.1",context:{deviceType:"Desktop / Laptop",operatingSystem:"Windows",browser:"Edge",browserVersion:"123.0.1.2",ipScope:"private"}
  });
  assert.deepEqual(collectSecurityDevice(request("192.168.1.9",{"user-agent":tablet})).context,{
    deviceType:"Tablet",operatingSystem:"iOS / iPadOS",browser:"Safari",browserVersion:"17.3",ipScope:"private"
  });
  assert.deepEqual(collectSecurityDevice(request("10.2.3.4",{"user-agent":phone})).context,{
    deviceType:"Mobile",operatingSystem:"Android",browser:"Chrome",browserVersion:"124.0",ipScope:"private"
  });
  assert.deepEqual(collectSecurityDevice(request("not an IP",{"user-agent":"unknown"})),{ipAddress:"",context:{ipScope:"unknown"}});
  assert.deepEqual(collectSecurityDevice(request("127.0.0.1",{"user-agent":"<script>alert(1)</script>"})).context,{ipScope:"private"});
});

test("caller location and forwarding headers cannot replace socket IP evidence", () => {
  assert.deepEqual(collectSecurityDevice(request("127.0.0.1", {"x-forwarded-for":"8.8.8.8", "x-ip-city":"Karachi"})), {ipAddress:"127.0.0.1",context:{ipScope:"private"}});
});

test("staged first-party browser ID is committed only after success and logged as a one-way pseudonym", async () => {
  const app=Fastify();
  await app.register(cookie);
  app.get("/failed",async(req)=>collectSecurityDevice(req).context);
  app.get("/staged",async(req)=>{prepareSecurityDevice(req);return collectSecurityDevice(req).context;});
  app.get("/success",async(req,reply)=>{
    prepareSecurityDevice(req);
    const metadata=collectSecurityDevice(req).context;
    securityDeviceCookie(req,reply);
    reply.setCookie("fixture_other","fixture",{path:"/"});
    return metadata;
  });
  try {
    const failed=await app.inject("/failed");
    assert.equal(failed.json().deviceId,undefined);
    assert.equal(failed.headers["set-cookie"],undefined);
    const staged=await app.inject("/staged");
    assert.match(staged.json().deviceId,/^[a-f0-9]{64}$/);
    assert.equal(staged.headers["set-cookie"],undefined,"transaction failure must not set any identifier");
    const success=await app.inject("/success");
    const pseudonym=success.json().deviceId;
    assert.match(pseudonym,/^[a-f0-9]{64}$/);
    const device=success.cookies.find(c=>c.name==="cf_security_device")!;
    assert.ok(device);
    assert.equal(device.path,"/api");
    assert.equal(device.httpOnly,true);
    assert.equal(device.sameSite?.toLowerCase(),"lax");
    assert.equal(device.maxAge,30*24*60*60);
    assert.ok(success.cookies.some(c=>c.name==="fixture_other"));
    assert.ok(!success.body.includes(device.value));
    const later=await app.inject({url:"/failed",cookies:{cf_security_device:device.value}});
    assert.equal(later.json().deviceId,pseudonym);
    const tampered=await app.inject({url:"/failed",cookies:{cf_security_device:device.value.replace(/^./,device.value[0]==="A"?"B":"A")}});
    assert.equal(tampered.json().deviceId,undefined);
    const old=device.value.split(".")[0]+"."+String(Math.floor(Date.now()/1000)-31*24*60*60);
    const signature=createHmac("sha256",env.COOKIE_SECRET).update("security-device-cookie:v1\0"+old).digest("base64url");
    const expired=await app.inject({url:"/failed",cookies:{cf_security_device:old+"."+signature}});
    assert.equal(expired.json().deviceId,undefined);
    const before=env.NODE_ENV;
    try{
      env.NODE_ENV="production";
      const secure=await app.inject("/success");
      assert.equal(secure.cookies.find(c=>c.name==="cf_security_device")?.secure,true);
    }finally{env.NODE_ENV=before;}
  } finally { await app.close(); }
});
