import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { query } from "../db/pool.js";
import { authenticate, requireRole } from "../plugins/auth.js";
import { collectSecurityDevice } from "../utils/security-device.js";
import { publicSecurityContext, redactAuditRow } from "../utils/security-context.js";

// Audit history is evidence: "delete" only moves a row to a reversible archive.
// The original audit_logs table remains untouched, including when an archive is restored.
export const auditManagerRoles = ["admin"];
export const securityAlertActions = ["auth.login_failed", "auth.refresh_rejected", "auth.suspicious_activity", "auth.new_device", "user.password_change", "user.role_change", "user.status_change", "google.recaptcha.settings", "cms_api_key.create", "cms_api_key.update", "cms_api_key.revoke", "cms_api_key.rotate", "audit.archive", "audit.restore"];
export const securityAlertWindowSql = "a.created_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours'";
const idSchema = z.coerce.number().int().positive().max(2147483647);
const viewSchema = z.enum(["active", "deleted", "all"]).default("active");
const filterSchema = z.enum(["all", "security"]).default("all");
const bulkSchema=z.strictObject({action:z.enum(["archive","restore"]),ids:z.array(z.number().int().positive().max(2147483647)).min(1).max(100).refine(ids=>new Set(ids).size===ids.length,"Duplicate record IDs")});

export async function auditRecordsRoutes(app: FastifyInstance) {
  // Admin-triggered, best-effort bounded retention. No original audit records,
  // archive records, original IP column or legacy details are changed.
  let nextRetentionCheck=0;
  app.get("/api/admin/audit-records", { preHandler: [authenticate] }, async (req, reply) => {
    const input = req.query as { view?: unknown; filter?: unknown };
    const view = viewSchema.safeParse(input.view);
    const filter = filterSchema.safeParse(input.filter);
    if (!view.success || !filter.success) return reply.code(400).send({ error: "Invalid audit record filter" });
    const canManage = auditManagerRoles.includes(req.authUser?.role ?? "");
    if (filter.data === "security" && !canManage) {
      return reply.code(403).send({ error: "Insufficient permissions" });
    }
    if (canManage && Date.now()>=nextRetentionCheck) {
      nextRetentionCheck=Date.now()+24*60*60*1000;
      try {
        await query(`WITH expired AS (
          SELECT id FROM audit_logs WHERE created_at < NOW()-INTERVAL '90 days' AND security_context <> '{}'::jsonb
          ORDER BY created_at,id LIMIT 500 FOR UPDATE SKIP LOCKED
        ) UPDATE audit_logs a SET security_context='{}'::jsonb FROM expired WHERE a.id=expired.id`);
      } catch {
        req.log.warn("Audit metadata retention cleanup could not run.");
        nextRetentionCheck=Date.now()+60*60*1000;
      }
    }
    const result = await query<Record<string,unknown>>(
      `SELECT a.id, a.action, a.entity_type, a.entity_id,
              CASE WHEN $4::boolean THEN a.ip_address ELSE '' END AS ip_address, a.created_at,
              CASE WHEN $4::boolean AND a.created_at >= NOW()-INTERVAL '90 days' THEN a.security_context ELSE '{}'::jsonb END AS security_context,
              CASE WHEN a.action IN ('audit.archive','audit.restore') THEN
                CASE WHEN jsonb_typeof(a.details->'record_ids')='array' THEN jsonb_array_length(a.details->'record_ids') ELSE 1 END
              END AS affected_records,
              u.name AS user_name, ar.archived_at, au.name AS archived_by_name
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       LEFT JOIN audit_log_archives ar ON ar.audit_log_id = a.id
       LEFT JOIN users au ON au.id = ar.archived_by
       WHERE ($1 = 'all' OR ($1 = 'active' AND ar.audit_log_id IS NULL)
                         OR ($1 = 'deleted' AND ar.audit_log_id IS NOT NULL))
         AND (NOT $2::boolean OR (a.action = ANY($3::text[]) AND ${securityAlertWindowSql}))
       ORDER BY a.created_at DESC, a.id DESC LIMIT 100`,
      [view.data, filter.data === "security", securityAlertActions, canManage]
    );
    return reply.header("Cache-Control","private, no-store").send({ items: result.rows.map(row=>redactAuditRow(row,canManage)), canManage });
  });

  // One parameterized statement retains every original event and records ONE
  // summary per operation, rather than producing one new event per selected row.
  app.post("/api/admin/audit-records/bulk", {preHandler:[authenticate,requireRole(auditManagerRoles)]}, async(req,reply)=>{
    const parsed=bulkSchema.safeParse(req.body);
    if(!parsed.success)return reply.code(400).send({error:"Invalid bulk audit action."});
    const {ids,action}=parsed.data;
    const actor=Number(req.authUser!.sub);
    const sql=action==="archive"?
      `WITH moved AS (
        INSERT INTO audit_log_archives (audit_log_id, archived_by)
        SELECT id,$2 FROM audit_logs WHERE id=ANY($1::int[])
        ON CONFLICT(audit_log_id) DO NOTHING RETURNING audit_log_id
      ), event AS (
        INSERT INTO audit_logs(user_id,action,entity_type,entity_id,details,ip_address,security_context)
        SELECT $2,'audit.archive','audit_log','bulk',jsonb_build_object('record_ids',jsonb_agg(audit_log_id ORDER BY audit_log_id),'record_count',count(*)),$3,$4::jsonb
        FROM moved HAVING count(*)>0 RETURNING id
      ) SELECT audit_log_id AS id FROM moved`:
      `WITH restored AS (
        DELETE FROM audit_log_archives ar USING audit_logs a
        WHERE ar.audit_log_id=a.id AND ar.audit_log_id=ANY($1::int[])
        RETURNING ar.audit_log_id
      ), event AS (
        INSERT INTO audit_logs(user_id,action,entity_type,entity_id,details,ip_address,security_context)
        SELECT $2,'audit.restore','audit_log','bulk',jsonb_build_object('record_ids',jsonb_agg(audit_log_id ORDER BY audit_log_id),'record_count',count(*)),$3,$4::jsonb
        FROM restored HAVING count(*)>0 RETURNING id
      ) SELECT audit_log_id AS id FROM restored`;
    const device=collectSecurityDevice(req);
    const result=await query<{id:number}>(sql,[ids,actor,device.ipAddress||"",JSON.stringify(publicSecurityContext({...device.context,status:"success"}))]);
    const updatedIds=result.rows.map(row=>Number(row.id));
    return reply.send({updatedIds,skipped:ids.length-updatedIds.length});
  });

  app.delete("/api/admin/audit-records/:id", { preHandler: [authenticate, requireRole(auditManagerRoles)] }, async (req, reply) => {
    const id = idSchema.safeParse((req.params as { id: unknown }).id);
    if (!id.success) return reply.code(400).send({ error: "Invalid audit record ID" });
    const actor = Number(req.authUser!.sub);
    const device=collectSecurityDevice(req);
    // An archive action and its own immutable audit event commit together.
    const result = await query<{ id: number }>(
      `WITH moved AS (
         INSERT INTO audit_log_archives (audit_log_id, archived_by)
         SELECT id, $2 FROM audit_logs
         WHERE id = $1
         ON CONFLICT (audit_log_id) DO NOTHING
         RETURNING audit_log_id
       ), event AS (
         INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address, security_context)
         SELECT $2, 'audit.archive', 'audit_log', audit_log_id::text,
                jsonb_build_object('archived_record_id', audit_log_id), $3, $4::jsonb FROM moved
         RETURNING id
       )
       SELECT audit_log_id AS id FROM moved`, [id.data, actor, device.ipAddress||"",JSON.stringify(publicSecurityContext({...device.context,status:"success"}))]
    );
    if (!result.rowCount) return reply.code(409).send({ error: "Record is already deleted or not found." });
    return reply.send({ ok: true });
  });

  app.post("/api/admin/audit-records/:id/restore", { preHandler: [authenticate, requireRole(auditManagerRoles)] }, async (req, reply) => {
    const id = idSchema.safeParse((req.params as { id: unknown }).id);
    if (!id.success) return reply.code(400).send({ error: "Invalid audit record ID" });
    const actor = Number(req.authUser!.sub);
    const device=collectSecurityDevice(req);
    const result = await query<{ id: number }>(
      `WITH restored AS (
         DELETE FROM audit_log_archives WHERE audit_log_id = $1 RETURNING audit_log_id
       ), event AS (
         INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address, security_context)
         SELECT $2, 'audit.restore', 'audit_log', audit_log_id::text,
                jsonb_build_object('restored_record_id', audit_log_id), $3, $4::jsonb FROM restored
         RETURNING id
       )
       SELECT audit_log_id AS id FROM restored`, [id.data, actor, device.ipAddress||"",JSON.stringify(publicSecurityContext({...device.context,status:"success"}))]
    );
    if (!result.rowCount) return reply.code(409).send({ error: "Record is not in deleted records." });
    return reply.send({ ok: true });
  });
}
