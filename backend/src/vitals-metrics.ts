import type { Redis } from "ioredis";

import { metricNames, type MetricName, type Vital } from "./vitals-contracts.js";
export { metricNames, parseVital, type MetricName, type Vital } from "./vitals-contracts.js";
// Fixed upper-bound buckets include the exact published CWV thresholds.
const buckets:Record<MetricName,number[]> = {
 CLS:[0,.025,.05,.075,.1,.15,.2,.25,.35,.5,.75,1,2,5,10],
 LCP:[100,250,500,750,1000,1500,2000,2500,3000,3500,4000,5000,7500,10000,30000,120000],
 INP:[16,50,100,150,200,250,300,400,500,750,1000,2000,5000,30000,120000],
 FCP:[100,250,500,750,1000,1500,1800,2000,2500,3000,4000,5000,10000,30000,120000],
 TTFB:[50,100,200,400,600,800,1000,1500,1800,2500,4000,5000,10000,30000,120000]
};
const hourMs=3600000, dayMs=86400000;
const minimumSamples=10;
const writeScript=`
local minute=tonumber(redis.call('GET',KEYS[1]) or '0')
local day=tonumber(redis.call('GET',KEYS[2]) or '0')
if minute>=tonumber(ARGV[1]) or day>=tonumber(ARGV[2]) then return 0 end
if redis.call('INCR',KEYS[1])==1 then redis.call('EXPIRE',KEYS[1],120) end
if redis.call('INCR',KEYS[2])==1 then redis.call('EXPIRE',KEYS[2],172800) end
redis.call('HINCRBY',KEYS[3],ARGV[3],1)
redis.call('EXPIRE',KEYS[3],604800)
return 1
`;
type Source={getRedisClient:()=>Redis|null; reportFailure:(operation:string,error:unknown)=>void};
type MetricSummary={name:MetricName;count:number;p75:number|null;rating:"good"|"needs improvement"|"poor"|"insufficient"|"diagnostic"};
export function summarizeVitals(rows:Record<string,string>[]):MetricSummary[]{
 return metricNames.map(name=>{
 const values=buckets[name], counts=values.map((_,i)=>rows.reduce((sum,row)=>{
  const n=Number(row[name+":"+i]??0);return sum+(Number.isSafeInteger(n)&&n>=0&&n<=10000?n:0);
 },0));
 const count=counts.reduce((a,b)=>a+b,0);
 if(count<minimumSamples)return {name,count,p75:null,rating:"insufficient"};
 let i=0,cumulative=counts[0]??0;const target=Math.ceil(count*.75);
 while(cumulative<target&&i<counts.length-1){i++;cumulative+=counts[i]??0}
 const p75=values[i]!;
 const limits=name==="CLS"?[.1,.25]:name==="LCP"?[2500,4000]:name==="INP"?[200,500]:null;
 return {name,count,p75,rating:limits?(p75<=limits[0]!?"good":p75<=limits[1]!?"needs improvement":"poor"):"diagnostic"};
 });
}
export class SharedVitals {
 constructor(private readonly source:Source,private readonly prefix="cf:perf:{vitals}:"){}
 async record(sample:Vital,now=Date.now()):Promise<"accepted"|"limited"|"unavailable"> {
  const redis=this.source.getRedisClient(); if(!redis)return "unavailable";
  const bucket=buckets[sample.name].findIndex(n=>n>=sample.value);
  if(bucket<0)return "unavailable";
  try{
   const result=await redis.eval(writeScript,3,this.prefix+"minute:"+Math.floor(now/60000),this.prefix+"day:"+Math.floor(now/dayMs),this.prefix+"hour:"+Math.floor(now/hourMs),120,3000,sample.name+":"+bucket);
   return result===1?"accepted":result===0?"limited":"unavailable";
  }catch(error){this.source.reportFailure("vitals_write",error);return "unavailable"}
 }
 async snapshot(now=Date.now()){
  const redis=this.source.getRedisClient(), current=Math.floor(now/hourMs);
  if(!redis)return {state:"unavailable" as const,windowHours:24,metrics:[] as MetricSummary[],latestHour:null as string|null};
  try{
   const pipe=redis.pipeline();for(let i=0;i<24;i++)pipe.hgetall(this.prefix+"hour:"+(current-i));
   const result=await pipe.exec();
   if(!result||result.length!==24||result.some(([err,value])=>err||!value||typeof value!=="object"))throw Error("Incomplete vital histogram");
   const rows=result.map(([,value])=>value as Record<string,string>);
   const metrics=summarizeVitals(rows), index=rows.findIndex(row=>Object.keys(row).length>0);
   return {state:index===-1?"no-samples" as const:"observed" as const,windowHours:24,metrics,latestHour:index===-1?null:new Date((current-index)*hourMs).toISOString()};
  }catch(error){this.source.reportFailure("vitals_read",error);return {state:"unavailable" as const,windowHours:24,metrics:[] as MetricSummary[],latestHour:null as string|null}}
 }
}

