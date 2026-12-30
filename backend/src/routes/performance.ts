import type { FastifyInstance } from "fastify";
import { cache } from "../cache/redis.js";
import { pool, databaseConnectionMode } from "../db/pool.js";
import { authenticate, requireRole } from "../plugins/auth.js";
import { querySnapshot, registerPerformanceMonitor } from "../performance.js";
import { SharedVitals } from "../vitals-metrics.js";

export const sharedVitals=new SharedVitals(cache);
type DbStats={state:"available"|"unavailable";rows:{id:string;calls:number;meanMs:number;maxMs:number;totalMs:number}[]};
let cachedDb:{until:number;value:DbStats}|undefined, pending:Promise<DbStats>|undefined;
async function postgresStats():Promise<DbStats>{
 if(cachedDb&&cachedDb.until>Date.now())return cachedDb.value;
 if(pending)return pending;
 pending=(async()=>{
  let result:DbStats={state:"unavailable",rows:[]};
  try{
   // Read-only capability check: never create extensions or expose statement text.
   const {rows}=await pool.query<{id:string;calls:number;mean:number;maximum:number;total:number}>(`SELECT queryid::text AS id,calls::float8 AS calls,mean_exec_time::float8 AS mean,max_exec_time::float8 AS maximum,total_exec_time::float8 AS total
   FROM pg_stat_statements WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database()) AND userid=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND calls>0 ORDER BY total_exec_time DESC LIMIT 10`);
   result={state:"available",rows:rows.map(r=>({id:r.id,calls:r.calls,meanMs:Math.round(r.mean),maxMs:Math.round(r.maximum),totalMs:Math.round(r.total)}))};
  }catch{/* extension may be unavailable or role may lack access */}
  cachedDb={until:Date.now()+60000,value:result};return result;
 })().finally(()=>{pending=undefined});
 return pending;
}
export async function performanceRoutes(app:FastifyInstance,{httpSnapshot}:{httpSnapshot:ReturnType<typeof registerPerformanceMonitor>}){
 app.get("/api/admin/performance",{preHandler:[authenticate,requireRole(["admin"])],config:{rateLimit:{max:12,timeWindow:"1 minute"}}},async(_req,reply)=>{
  reply.header("Cache-Control","no-store");
  const [vitals,postgres]=await Promise.all([sharedVitals.snapshot(),postgresStats()]);
  return {vitals,http:httpSnapshot(),database:{...querySnapshot(),pool:{total:pool.totalCount,idle:pool.idleCount,waiting:pool.waitingCount,max:pool.options.max??null,connectionMode:databaseConnectionMode()},postgres},
   cache:{...cache.performanceSnapshot(),redisConnected:cache.isRedisConnected()},updatedAt:new Date().toISOString()};
 });
}

