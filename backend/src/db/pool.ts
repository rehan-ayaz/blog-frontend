import { beginQuery,finishQuery } from "../performance.js";
import { Pool, type QueryResult, type QueryResultRow } from "pg";
import { env } from "../config/env.js";
import { transactionContext } from "./transaction-context.js";

const rawPoolSize=Number(process.env.CONTENTFLOW_DB_POOL_MAX);
const poolMax=Number.isInteger(rawPoolSize)&&rawPoolSize>=1&&rawPoolSize<=30?rawPoolSize:15;
export function databaseConnectionMode(){
 try{
  const host=new URL(env.DATABASE_URL).hostname;
  if(["localhost","127.0.0.1","[::1]"].includes(host))return "loopback";
  if(host.endsWith(".neon.tech"))return /-pooler\./.test(host)?"neon-pooled":"neon-direct";
 }catch{}
 return "other";
}
export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  ssl: process.env.CONTENTFLOW_NEON_DATABASE_URL ? { rejectUnauthorized: true } :
    process.env.DATABASE_SSL_CA ? { ca: process.env.DATABASE_SSL_CA, rejectUnauthorized: true } : undefined,
  max: poolMax,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000
});

let lastPoolWarning=0;
pool.on("error",()=>{if(Date.now()-lastPoolWarning>30000){lastPoolWarning=Date.now();console.warn("[database] Idle connection failed; pool will replace it.");}});

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<QueryResult<T>> {
  const start=beginQuery(); let failed=true;
  try { const result=await (transactionContext.getStore()?.client ?? pool).query<T>(text, params);failed=false;return result; }
  finally { finishQuery(text,start,failed); }
}
