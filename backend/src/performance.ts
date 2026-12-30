import { performance } from "node:perf_hooks";
import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";

const bounds=[1,5,10,25,50,100,200,300,500,750,1000,2000,5000,10000,30000,120000];
class TimingWindow {
 start=Date.now(); count=0; failed=0; slow=0; maximum=0; active=0; peak=0; rejected=0;
 private buckets=Array(bounds.length+1).fill(0) as number[];
 rotate(now=Date.now()){if(now-this.start<3600000)return;this.start=now;this.count=0;this.failed=0;this.slow=0;this.maximum=0;this.peak=this.active;this.rejected=0;this.buckets.fill(0)}
 begin(){this.rotate();this.active++;this.peak=Math.max(this.peak,this.active);return performance.now()}
 finish(start:number,failed:boolean,slowMs:number,rejected=false){this.active=Math.max(0,this.active-1);this.rotate();const ms=Math.max(0,performance.now()-start);this.count++;if(failed)this.failed++;if(rejected)this.rejected++;if(ms>=slowMs)this.slow++;this.maximum=Math.max(this.maximum,ms);const i=bounds.findIndex(b=>ms<=b);this.buckets[i<0?bounds.length:i]!++;return ms}
 snapshot(){this.rotate();let sum=0,index=this.buckets.findIndex(n=>{sum+=n;return sum>=Math.ceil(this.count*.95)});if(index<0)index=bounds.length;
 return {windowStartedAt:new Date(this.start).toISOString(),count:this.count,failed:this.failed,slow:this.slow,active:this.active,peak:this.peak,rejected:this.rejected,p95Ms:this.count?(bounds[index]??Math.ceil(this.maximum)):null,maxMs:this.count?Math.ceil(this.maximum):null}}
}
export const queryTiming=new TimingWindow();
const slowQueries=new Map<string,{operation:string;count:number;totalMs:number;maxMs:number}>();
let slowWindow=queryTiming.start;
function rotateSlow(){queryTiming.rotate();if(slowWindow!==queryTiming.start){slowWindow=queryTiming.start;slowQueries.clear()}}
export function beginQuery(){return queryTiming.begin()}
export function finishQuery(sql:string,start:number,failed:boolean){
 const ms=queryTiming.finish(start,failed,500);rotateSlow();if(ms<500)return;
 // Hash the statement template; never retain SQL, parameters, or user data.
 const operation=(sql.trim().match(/^(SELECT|INSERT|UPDATE|DELETE|WITH|CREATE|ALTER|DROP|BEGIN|COMMIT|ROLLBACK)/i)?.[0]??"OTHER").toUpperCase();
 const id=createHash("sha256").update(sql.replace(/\s+/g," ").trim()).digest("hex").slice(0,12);
 const existing=slowQueries.get(id);
 if(!existing&&slowQueries.size>=32)return;
 const row=existing??{operation,count:0,totalMs:0,maxMs:0};row.count++;row.totalMs+=ms;row.maxMs=Math.max(row.maxMs,ms);slowQueries.set(id,row);
}
export function querySnapshot(){rotateSlow();return {...queryTiming.snapshot(),thresholdMs:500,slowQueries:[...slowQueries].map(([id,v])=>({id,operation:v.operation,count:v.count,meanMs:Math.ceil(v.totalMs/v.count),maxMs:Math.ceil(v.maxMs)})).sort((a,b)=>b.maxMs-a.maxMs).slice(0,10)}}
export function registerPerformanceMonitor(app:FastifyInstance,limit=96){
 const timing=new TimingWindow();
 let publicActive=0,publicPeak=0,publicWindow=timing.start;
 const started=new WeakMap<FastifyRequest,{start:number;publicRead:boolean;rejected:boolean}>();
 function rotatePublic(){timing.rotate();if(publicWindow!==timing.start){publicWindow=timing.start;publicPeak=publicActive}}
 function finish(req:FastifyRequest,status:number){
  const entry=started.get(req);if(!entry)return;
  started.delete(req);if(entry.publicRead)publicActive=Math.max(0,publicActive-1);
  timing.finish(entry.start,status>=500,1000,entry.rejected||status===429);rotatePublic();
 }
 app.addHook("onRequest",async(req,reply)=>{
  const route=req.routeOptions.url||"";
  if(route==="/api/vitals"||route==="/api/admin/performance")return;
  const entry={start:timing.begin(),publicRead:false,rejected:false};started.set(req,entry);rotatePublic();
  const isPublicRead=["GET","HEAD"].includes(req.method)&&/^\/api\/(?:posts|pages|categories|tags|authors|settings\/public|menus\/locations|manifest)(?:\/|$)/.test(route);
  if(!isPublicRead)return;
  if(publicActive>=limit){entry.rejected=true;return reply.header("Retry-After","1").header("Cache-Control","no-store").code(503).send({error:"Site is busy. Please try again shortly."})}
  entry.publicRead=true;publicActive++;publicPeak=Math.max(publicPeak,publicActive);
 });
 app.addHook("onResponse",async(req,reply)=>finish(req,reply.statusCode));
 app.addHook("onRequestAbort",async req=>finish(req,499));
 app.addHook("onTimeout",async req=>finish(req,503));
 return ()=>{rotatePublic();return {...timing.snapshot(),publicActive,publicPeak,publicReadLimit:limit,scope:"current backend process" as const}};
}

