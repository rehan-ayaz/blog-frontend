import type { PoolClient } from "pg";
import { auditArchiveRetentionDays, auditCleanupBatchLimit, auditLogRetentionDays } from "./database-optimizer.js";

const eligible = `a.created_at < CURRENT_TIMESTAMP - make_interval(days => ${auditLogRetentionDays})
  AND ar.archived_at < CURRENT_TIMESTAMP - make_interval(days => ${auditArchiveRetentionDays})`;
const candidates = `SELECT a.id FROM public.audit_logs a
  JOIN public.audit_log_archives ar ON ar.audit_log_id=a.id WHERE ${eligible}
  ORDER BY a.created_at,a.id LIMIT ${auditCleanupBatchLimit}`;

export async function archivedAuditLogCount(db: Pick<PoolClient,"query">) {
  return Number((await db.query<{eligible:number}>(`SELECT count(*)::int AS eligible FROM (${candidates}) candidates`)).rows[0]?.eligible ?? 0);
}

/** Explicit, bounded retention cleanup only. Ordinary archive/restore never
 * deletes original events; Clean All deliberately does not invoke this action. */
export async function cleanArchivedAuditLogs(db: PoolClient, expected: number) {
  await db.query("LOCK TABLE public.audit_logs, public.audit_log_archives IN SHARE ROW EXCLUSIVE MODE");
  const {rows}=await db.query<{child:string;parent:string;definition:string}>(`SELECT conrelid::regclass::text AS child,confrelid::regclass::text AS parent,pg_get_constraintdef(oid) AS definition
    FROM pg_constraint WHERE contype='f' AND confrelid IN ('public.audit_logs'::regclass,'public.audit_log_archives'::regclass)`);
  if(rows.some(row=>row.child!=="audit_log_archives"||row.parent!=="audit_logs"||row.definition!=="FOREIGN KEY (audit_log_id) REFERENCES audit_logs(id) ON DELETE CASCADE")) throw Error("Unreviewed audit cleanup relationship");
  const triggers=await db.query(`SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgenabled<>'D' AND (tgtype & 8)<>0
    AND tgrelid IN ('public.audit_logs'::regclass,'public.audit_log_archives'::regclass) LIMIT 1`);
  if(triggers.rowCount) throw Error("Unreviewed audit deletion trigger");
  const selection=await db.query<{id:number}>(candidates);
  if(selection.rows.length!==expected) return null;
  const ids=selection.rows.map(row=>row.id);
  if(ids.length) await db.query("DELETE FROM public.audit_logs WHERE id=ANY($1::int[])",[ids]);
  return {removed:ids.length,skipped:0,publicContentChanged:false,removedIds:ids};
}
