import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { Redis } from "ioredis";
import { SharedVitals } from "../src/vitals-metrics.js";
const port=Number(process.env.CONTENTFLOW_TEST_REDIS_PORT??0);
test("real isolated Redis combines two collectors, bounds budgets and expires anonymous buckets",{skip:!port,timeout:20000},async()=>{
 assert.ok(Number.isInteger(port)&&port>0&&port<65536);
 const redis=new Redis("redis://127.0.0.1:"+port+"/15",{maxRetriesPerRequest:0,retryStrategy:()=>null});
 const second=new Redis("redis://127.0.0.1:"+port+"/15",{maxRetriesPerRequest:0,retryStrategy:()=>null});
 redis.on("error",()=>{});second.on("error",()=>{});
 const prefix="cf-perf-test:{"+randomUUID()+"}:";
 const now=Date.now(),keys=[prefix+"minute:"+Math.floor(now/60000),prefix+"day:"+Math.floor(now/86400000),prefix+"hour:"+Math.floor(now/3600000)];
 try{
  await Promise.all([redis.ping(),second.ping()]);
  const a=new SharedVitals({getRedisClient:()=>redis,reportFailure:()=>{}},prefix),b=new SharedVitals({getRedisClient:()=>second,reportFailure:()=>{}},prefix);
  const values=await Promise.all(Array.from({length:150},(_,i)=>(i%2?a:b).record({name:"LCP",value:i%2?2000:2500},now)));
  assert.equal(values.filter(v=>v==="accepted").length,120);assert.equal(values.filter(v=>v==="limited").length,30);
  const snapshot=await a.snapshot(now);assert.equal(snapshot.state,"observed");assert.deepEqual(snapshot.metrics.find(m=>m.name==="LCP"),{name:"LCP",count:120,p75:2500,rating:"good"});
  assert.ok((await redis.ttl(keys[2]!))>0);assert.ok(Object.keys(await redis.hgetall(keys[2]!)).every(k=>/^LCP:\d+$/.test(k)));
  const absent=new SharedVitals({getRedisClient:()=>null,reportFailure:()=>{}},prefix);
  assert.equal((await absent.snapshot()).state,"unavailable");
 }finally{try{await redis.del(...keys)}finally{redis.disconnect();second.disconnect()}}
});

