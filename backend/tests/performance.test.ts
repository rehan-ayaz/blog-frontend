import assert from "node:assert/strict";
import test from "node:test";
import { performance } from "node:perf_hooks";
import Fastify from "fastify";
import { CacheService } from "../src/cache/redis.js";
import { beginQuery, finishQuery, querySnapshot, registerPerformanceMonitor } from "../src/performance.js";
import { summarizeVitals, parseVital } from "../src/vitals-metrics.js";
import { setTimeout as delay } from "node:timers/promises";

test("CWV histograms expose bounded p75, threshold ratings, and minimum sample count",()=>{
 assert.equal(parseVital({name:"LCP",value:2000,path:"/private"}),null);
 assert.equal(parseVital({name:"INP",value:Infinity}),null);
 const result=summarizeVitals([{"LCP:7":"8","LCP:10":"2","CLS:4":"10","INP:7":"9"},{"LCP:10":"1"}]);
 assert.deepEqual(result.find(x=>x.name==="LCP"),{name:"LCP",count:11,p75:4000,rating:"needs improvement"});
 assert.equal(result.find(x=>x.name==="CLS")?.rating,"good");
 assert.equal(result.find(x=>x.name==="INP")?.p75,null);
});
test("fallback cache bounds entries and bytes, coalesces misses and recovers rejected loader", async()=>{
 const c=new CacheService(null,false);
 for(let i=0;i<600;i++)await c.set("key:"+i,{value:i},300);
 assert.equal(c.performanceSnapshot().memoryEntries,512);
 assert.equal(await c.get("key:0"),null);
 assert.deepEqual(await c.get("key:599"),{value:599});
 const big="x".repeat(900000);
 for(let i=0;i<24;i++)await c.set("large:"+i,big,300);
 assert.ok(c.performanceSnapshot().memoryBytes<=16*1024*1024);
 await c.set("over-limit","x".repeat(1100000),300);assert.equal(await c.get("over-limit"),null);
 let loads=0;const values=await Promise.all(Array.from({length:60},()=>c.load("same",async()=>{loads++;await delay(20);return 42})));
 assert.equal(loads,1);assert.ok(values.every(v=>v===42));assert.equal(c.performanceSnapshot().coalesced,59);
 await assert.rejects(c.load("fail",async()=>{throw Error("fixture")}));
 assert.equal(await c.load("fail",async()=>7),7);
 await c.bumpVersion();assert.equal(c.performanceSnapshot().memoryBytes,0);
});
test("concurrent public traffic is bounded without blocking health and releases slots",async t=>{
 const app=Fastify();t.after(()=>app.close());const snapshot=registerPerformanceMonitor(app,8);
 let release!:()=>void;const gate=new Promise<void>(r=>{release=r});
 app.get("/api/posts",async()=>{await gate;return {ok:true}});app.get("/api/health",async()=>({ok:true}));
 const wave=Array.from({length:32},()=>app.inject({url:"/api/posts"}));
 try{for(let i=0;i<50&&snapshot().publicActive<8;i++)await delay(5);assert.equal(snapshot().publicActive,8);
 assert.equal((await app.inject({url:"/api/health"})).statusCode,200)}finally{release()}
 const results=await Promise.all(wave);assert.equal(results.filter(r=>r.statusCode===200).length,8);assert.equal(results.filter(r=>r.statusCode===503).length,24);
 assert.ok(results.filter(r=>r.statusCode===503).every(r=>r.headers["retry-after"]==="1"));
 assert.equal(snapshot().publicActive,0);assert.equal(snapshot().publicPeak,8);assert.equal(snapshot().rejected,24);
 assert.equal((await app.inject({url:"/api/posts"})).statusCode,200);
});
test("slow query monitoring records only a hash and operation, not SQL values",()=>{
 const start=beginQuery();finishQuery("SELECT confidential_fixture_value",performance.now()-501,false);
 const result=querySnapshot();assert.ok(result.slow>=1);assert.ok(result.slowQueries.some(q=>q.operation==="SELECT"&&q.maxMs>=500));assert.ok(!JSON.stringify(result).includes("confidential_fixture_value"));
 assert.ok(start>=0);
});


test("performance dashboard is admin-only, and missing native stats remain unavailable", async t=>{
 const [{default:cookie},{performanceRoutes},{pool},{signAccessToken}]=await Promise.all([
  import("@fastify/cookie"),import("../src/routes/performance.js"),import("../src/db/pool.js"),import("../src/utils/crypto.js")
 ]);
 const app=Fastify();await app.register(cookie);const monitor=registerPerformanceMonitor(app,8);await app.register(performanceRoutes,{httpSnapshot:monitor});
 const original=pool.query;
 t.after(async()=>{pool.query=original;await app.close()});
 pool.query=(async(sql:unknown,values:unknown[]=[])=>{
  if(String(sql).includes("pg_stat_statements"))throw Error("Unavailable fixture extension");
  return {rows:[{name:"Fixture",email:"fixture@example.invalid",role:values[0]==="1"?"admin":"editor"}]};
 }) as typeof pool.query;
 const auth=async(id:string,role:string)=>({authorization:"Bearer "+await signAccessToken({sub:id,name:"Fixture",email:"fixture@example.invalid",role})});
 assert.equal((await app.inject({url:"/api/admin/performance"})).statusCode,401);
 assert.equal((await app.inject({url:"/api/admin/performance",headers:await auth("2","editor")})).statusCode,403);
 const response=await app.inject({url:"/api/admin/performance",headers:await auth("1","admin")});
 assert.equal(response.statusCode,200);assert.equal(response.headers["cache-control"],"no-store");
 const data=response.json();assert.equal(data.vitals.state,"unavailable");assert.equal(data.database.postgres.state,"unavailable");
 assert.ok(!JSON.stringify(data).includes("fixture@example.invalid"));
});
