import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { performance } from "node:perf_hooks";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
const source=new URL(process.env.DATABASE_URL??"postgresql://unconfigured.invalid/postgres");
const enabled=process.env.CONTENTFLOW_TEST_LOCAL_FIXTURES==="1"&&["localhost","127.0.0.1","[::1]"].includes(source.hostname)&&["postgresql:","postgres:"].includes(source.protocol);
const fixtureName="cf_scale_test_"+randomUUID().replace(/-/g,"").slice(0,16);
test("real local HTTP posts workload, PostgreSQL pool and cache recover after concurrent waves",{skip:!enabled,timeout:120000},async()=>{
 const managerUrl=new URL(source);managerUrl.pathname="/postgres";
 const manager=new Client({connectionString:managerUrl.href,connectionTimeoutMillis:5000});let created=false;
 let app:FastifyInstance|undefined,dispose:undefined|(()=>Promise<void>);
 try{
  await manager.connect();await manager.query('CREATE DATABASE "'+fixtureName+'"');created=true;
  source.pathname="/"+fixtureName;
  Object.assign(process.env,{DATABASE_URL:source.href,NODE_ENV:"test",CONTENTFLOW_USE_HOSTED_DATABASE:"false",REDIS_URL:"redis://127.0.0.1:1",SCHEDULED_PUBLISHING_ENABLED:"false"});
  delete process.env.CONTENTFLOW_NEON_DATABASE_URL;
  const [{pool,query},{runMigrations},{postsRoutes},{categoriesRoutes},{cache},{registerPerformanceMonitor,querySnapshot},{default:Fastify}]=await Promise.all([
   import("../src/db/pool.js"),import("../src/db/migrate.js"),import("../src/routes/posts.js"),import("../src/routes/categories.js"),import("../src/cache/redis.js"),import("../src/performance.js"),import("fastify")
  ]);
  dispose=async()=>{cache.close();await pool.end()};
  await runMigrations();
  await query("INSERT INTO posts(title,slug,status,excerpt,content_html,published_at) SELECT 'Fixture '||i,'scale-fixture-'||i,'published','Synthetic content','<p>Fixture</p>',NOW() FROM generate_series(1,250) AS i");
  const category=(await query<{id:number}>("INSERT INTO categories(name,slug) VALUES ('Fixture published','fixture-published') RETURNING id")).rows[0]!.id;
  const empty=(await query<{id:number}>("INSERT INTO categories(name,slug) VALUES ('Fixture draft only','fixture-draft-only') RETURNING id")).rows[0]!.id;
  await query("UPDATE posts SET category_id=$1 WHERE slug IN ('scale-fixture-1','scale-fixture-2')",[category]);
  await query("INSERT INTO posts(title,slug,status,excerpt,content_html,category_id) VALUES ('Draft one','fixture-draft-one','draft','','<p>Draft</p>',$1),('Draft two','fixture-draft-two','draft','','<p>Draft</p>',$2)",[category,empty]);
  app=Fastify({logger:false});const snapshot=registerPerformanceMonitor(app,32);
  await app.register(postsRoutes);await app.register(categoriesRoutes);app.get("/api/health",async()=>({ok:true}));
  await app.listen({host:"127.0.0.1",port:0});
  const address=app.server.address() as AddressInfo;assert.equal(address.address,"127.0.0.1");const origin="http://127.0.0.1:"+address.port;
  // Concurrent category misses must preserve zero-count categories and exclude drafts.
  const categoryResponses=await Promise.all(Array.from({length:8},()=>fetch(origin+"/api/categories",{signal:AbortSignal.timeout(10000)})));
  for(const response of categoryResponses){
   assert.equal(response.status,200);
   const {items}=await response.json() as {items:Array<{slug:string;post_count:number}>};
   assert.equal(items.find(item=>item.slug==="fixture-published")?.post_count,2);
   assert.equal(items.find(item=>item.slug==="fixture-draft-only")?.post_count,0);
  }
  let acceptedTotal=0;
  async function wave(concurrency:number,requests:number){
   const started=performance.now();let next=0,success=0,rejected=0;const delays:number[]=[],successfulDelays:number[]=[];
   await Promise.all(Array.from({length:concurrency},async()=>{
    for(;;){const index=next++;if(index>=requests)break;const path=index%4===0?"/api/posts/scale-fixture-1":"/api/posts?page=1&limit=12";
     const t=performance.now(),response=await fetch(origin+path,{signal:AbortSignal.timeout(15000),headers:{Connection:"keep-alive"}});delays.push(performance.now()-t);
     if(response.status===503){rejected++;await response.text();assert.equal(response.headers.get("retry-after"),"1");continue}
     assert.equal(response.status,200);
     const body=await response.json() as {items?:unknown[];post?:unknown;total?:number};
     if(path.includes("page=")){assert.equal(body.total,250);assert.equal(body.items?.length,12)}else assert.ok(body.post);
     success++;successfulDelays.push(performance.now()-t);
    }
   }));
   delays.sort((a,b)=>a-b);successfulDelays.sort((a,b)=>a-b);
   const p95=Math.ceil(delays[Math.ceil(delays.length*.95)-1]!),acceptedP95=Math.ceil(successfulDelays[Math.ceil(successfulDelays.length*.95)-1]!),elapsed=performance.now()-started;
   console.log("[scale] "+JSON.stringify({concurrency,requests,success,controlled503:rejected,p95Ms:p95,acceptedP95Ms:acceptedP95,requestsPerSecond:Math.round(requests/(elapsed/1000))}));
   assert.equal(success+rejected,requests);assert.ok(success>0);assert.ok(p95<15000&&acceptedP95<15000);acceptedTotal+=success;
   return {success,rejected};
  }
  for(const [concurrency,requests] of [[1,20],[10,100],[25,200],[64,256],[100,300]] as const){
   // A fresh generation before each phase means real cold and warm reads.
   await cache.bumpVersion();await wave(concurrency,requests);
  }
  const after=await fetch(origin+"/api/posts?limit=12",{signal:AbortSignal.timeout(5000)});assert.equal(after.status,200);await after.text();
  const health=await fetch(origin+"/api/health");assert.equal(health.status,200);await health.text();
  const stats=snapshot(),cacheStats=cache.performanceSnapshot(),db=querySnapshot();
  assert.ok(stats.publicPeak<=32);assert.equal(stats.publicActive,0);assert.ok(cacheStats.memoryHits>0);assert.ok(cacheStats.coalesced>0);assert.ok(db.count>0);assert.ok(pool.totalCount<=15);assert.equal(pool.waitingCount,0);assert.ok(acceptedTotal>0);
  console.log("[scale] "+JSON.stringify({peakAdmitted:stats.publicPeak,cacheHits:cacheStats.memoryHits,coalesced:cacheStats.coalesced,dbQueries:db.count,dbP95Ms:db.p95Ms,poolTotal:pool.totalCount,poolWaiting:pool.waitingCount,postStressRecovery:true}));
  // One intentionally slow, read-only statement in the disposable DB validates actual timing, not just threshold math.
  const beforeSlow=querySnapshot().slow;
  await query("SELECT pg_sleep(0.55)");
  const slow=querySnapshot();
  assert.equal(slow.slow,beforeSlow+1);
  assert.ok(slow.slowQueries.some(q=>q.operation==="SELECT"&&q.maxMs>=500));
  assert.ok(!JSON.stringify(slow).includes("pg_sleep"));
  console.log("[scale] "+JSON.stringify({actualSlowQueryDetected:true,thresholdMs:500,poolWaiting:pool.waitingCount}));
 }finally{
  if(app)await app.close();
  if(dispose)await dispose();
  if(created){assert.match(fixtureName,/^cf_scale_test_[a-f0-9]{16}$/);await manager.query('DROP DATABASE "'+fixtureName+'"')}
  await manager.end();
 }
});

