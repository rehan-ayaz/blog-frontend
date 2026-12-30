import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import type { Redis } from "ioredis";
import { makeRateLimitStore, type RateLimitSource } from "../src/cache/rate-limit-store.js";
import { registerAuthenticationRateLimits, rateLimitClientKey, type RateLimitBlockedEvent } from "../src/plugins/auth-rate-limits.js";

async function fixture(source: RateLimitSource, requireShared: boolean, recordBlocked?: (event: RateLimitBlockedEvent) => Promise<void>) {
  const app = Fastify();
  await app.register(rateLimit, { max: 120, timeWindow: 60_000, store: makeRateLimitStore(source), keyGenerator: req => rateLimitClientKey(req) });
  registerAuthenticationRateLimits(app, source, { requireShared, signingSecret: "fixture only", namespace: "account-test:", ...(recordBlocked && {recordBlocked: (_req, event) => recordBlocked(event)}) });
  let passwordChecks = 0;
  for (const route of ["login", "register"]) {
    app.post("/api/auth/" + route, { config: { rateLimit: { max: route === "login" ? 10 : 5 } } }, async () => {
      passwordChecks++;
      return { checked: true };
    });
  }
  app.post("/api/auth/refresh", async () => ({ refreshed: true }));
  app.post("/api/auth/logout", async () => ({ signedOut: true }));
  app.get("/public", async () => ({ ok: true }));
  return { app, passwordChecks: () => passwordChecks };
}

const offline: RateLimitSource = { getRedisClient: () => null, reportFailure() {} };

function attempt(app: Awaited<ReturnType<typeof fixture>>["app"], email: string, ip: string, route = "login") {
  return app.inject({ method: "POST", url: "/api/auth/" + route, remoteAddress: ip, payload: { email, password: "fixture-not-real" } });
}

test("untrusted forwarding headers cannot choose rate-limit keys", () => {
  assert.equal(rateLimitClientKey({ ip: "::ffff:192.0.2.1", headers: { "x-forwarded-for": "192.0.2.3", "x-forwarded-client-ip": "192.0.2.4" } }), "192.0.2.1");
  assert.equal(rateLimitClientKey({ ip: "192.0.2.1", headers: { "x-forwarded-client-ip": "192.0.2.4" } }), "192.0.2.1");
  assert.equal(rateLimitClientKey({ ip: "192.0.2.1", headers: { "x-forwarded-client-ip": "192.0.2.4,192.0.2.5" } }), "192.0.2.1");
  assert.equal(rateLimitClientKey({ ip: "2001:0db8:0000:0000:0000:0000:0000:0001", headers: {} }), "2001:db8::1");
});

test("local outage still enforces route-IP and normalized account limits", async () => {
  let evidence = 0;
  const { app, passwordChecks } = await fixture(offline, false, async () => { evidence++; });
  try {
    for (let i=0;i<12;i++) assert.equal((await attempt(app,i%2?"Case@Example.invalid":"case@example.invalid","192.0.2."+String(i+1))).statusCode,200);
    const account = await attempt(app,"CASE@example.invalid","192.0.2.99");
    assert.equal(account.statusCode,429);
    assert.ok(Number(account.headers["retry-after"])>0);
    assert.equal(passwordChecks(),12);
    assert.equal(evidence,0,"instance-memory fallback cannot flood evidence records");
    for(let i=0;i<10;i++) assert.equal((await attempt(app,"vary"+i+"@example.invalid","198.51.100.1")).statusCode,200);
    assert.equal((await attempt(app,"another@example.invalid","198.51.100.1")).statusCode,429);
    const health=await app.inject("/api/health/security");
    assert.equal(health.statusCode,200);
    assert.deepEqual(health.json(),{status:"degraded",rateLimiter:"memory",shared:false,credentialChecksReady:true});
  } finally { await app.close(); }
});

test("production Redis outage fails closed for new credential checks; public/refresh/logout stay available", async () => {
  const { app, passwordChecks } = await fixture(offline, true);
  try {
    const blocked=await attempt(app,"account@example.invalid","192.0.2.1");
    assert.equal(blocked.statusCode,503);
    assert.equal(blocked.headers["retry-after"],"30");
    assert.equal((await attempt(app,"account@example.invalid","192.0.2.1","register")).statusCode,503);
    assert.equal(passwordChecks(),0);
    assert.equal((await app.inject("/api/health/security")).statusCode,503);
    assert.equal((await app.inject("/public")).statusCode,200);
    for(const path of ["refresh","logout"]) assert.equal((await app.inject({method:"POST",url:"/api/auth/"+path})).statusCode,200);
  } finally { await app.close(); }
});

test("distributed account attempts share one hashed counter across two instances and recover after command failure", async () => {
  const counts=new Map<string,number>();
  let commandsFail=false;
  const source:RateLimitSource={
    getRedisClient:()=>({eval:async(_script:string,numKeys:number,key:string,_window:number,_max:number,_cont:string,_backoff:string,increment:number)=>{
      if(commandsFail) throw Error("fixture disconnected");
      if(numKeys===0) return 1;
      const n=(counts.get(key)??0)+increment; counts.set(key,n);return [n,_window];
    }} as unknown as Redis),
    reportFailure(){}
  };
  const evidence:RateLimitBlockedEvent[]=[];
  const recordBlocked=async(event:RateLimitBlockedEvent)=>{evidence.push(event);throw new Error("fixture audit DB down");};
  const one=await fixture(source,true,recordBlocked), two=await fixture(source,true,recordBlocked);
  try {
    for(let i=0;i<12;i++) assert.equal((await attempt(i%2?one.app:two.app,"shared@example.invalid","192.0.2."+String(i+1))).statusCode,200);
    assert.equal((await attempt(two.app,"SHARED@example.invalid","192.0.2.99")).statusCode,429);
    assert.equal((await attempt(one.app,"SHARED@example.invalid","192.0.2.100")).statusCode,429);
    assert.deepEqual(evidence,[{action:"login"}],"only atomic crossing records evidence even if audit DB fails");
    for(let i=0;i<13;i++) await attempt(one.app,"invalid@@example.invalid","203.0.113."+String(i+1));
    assert.equal(evidence.length,1,"malformed identifiers do not create account evidence");
    const keys=[...counts.keys()].filter(k=>/^account-test:[a-f0-9]{64}$/.test(k));
    assert.equal(keys.length,1);
    assert.match(keys[0]!,/^account-test:[a-f0-9]{64}$/);
    assert.equal((await one.app.inject("/api/health/security")).json().shared,true);
    commandsFail=true;
    assert.equal((await attempt(one.app,"new@example.invalid","192.0.2.99")).statusCode,503);
    assert.equal((await one.app.inject("/api/health/security")).statusCode,503);
    commandsFail=false;
    assert.equal((await attempt(one.app,"new@example.invalid","192.0.2.98")).statusCode,200);
    assert.equal((await one.app.inject("/api/health/security")).statusCode,200);
  } finally { await one.app.close(); await two.app.close(); }
});

test("Redis URL policy requires verified-TLS scheme for production remote endpoints", async () => {
  const { isSafeRedisUrl }=await import("../src/config/env.js");
  assert.equal(isSafeRedisUrl("redis://127.0.0.1:6379/14",true),true);
  assert.equal(isSafeRedisUrl("redis://remote.example.invalid:6379",false),true);
  assert.equal(isSafeRedisUrl("redis://remote.example.invalid:6379",true),false);
  assert.equal(isSafeRedisUrl("rediss://user:fixture@remote.example.invalid:6379/0",true),true);
  assert.equal(isSafeRedisUrl("rediss://remote.example.invalid:6379?rejectUnauthorized=false",true),false);
  assert.equal(isSafeRedisUrl("https://remote.example.invalid",true),false);
});

test("strict credential checks wait for a cold shared connection and never fall back if readiness times out",async()=>{
  const counts=new Map<string,number>();
  let ready=false,waits=0;
  const redis={eval:async(_s:string,_num:number,key:string,window:number,_max:number,_cont:string,_backoff:string,increment:number)=>{
    const n=(counts.get(key)??0)+increment;counts.set(key,n);return [n,window];
  }} as unknown as Redis;
  const source:RateLimitSource={getRedisClient:()=>ready?redis:null,waitForRedisReady:async()=>{waits++;ready=true;return redis},reportFailure(){}};
  const online=await fixture(source,true);
  try {
    const status=await online.app.inject("/api/health/security");
    assert.equal(status.statusCode,200);
    assert.equal(status.json().credentialChecksReady,true);
    assert.equal(waits,1);
    assert.equal((await attempt(online.app,"cold@example.invalid","192.0.2.10")).statusCode,200);
    assert.equal(online.passwordChecks(),1);
  } finally {await online.app.close();}
  const unavailable=await fixture({getRedisClient:()=>null,waitForRedisReady:async()=>null,reportFailure(){}},true);
  try {assert.equal((await attempt(unavailable.app,"cold@example.invalid","192.0.2.11")).statusCode,503);assert.equal(unavailable.passwordChecks(),0);}
  finally{await unavailable.app.close();}
});
