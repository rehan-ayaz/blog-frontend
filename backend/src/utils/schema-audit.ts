import type { FastifyRequest } from "fastify";
import { query } from "../db/pool.js";

// Record a rejected change, not its raw JSON-LD, in the existing audit trail.
export async function recordSchemaRejection(req: FastifyRequest, kind: "schema_page" | "schema_post" | "schema_global", id: string, message: string) {
  const actor = Number(req.authUser?.sub);
  try {
    await query(
      "INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, 'schema.validation_rejected', $2, $3, $4::jsonb)",
      [Number.isInteger(actor) && actor > 0 ? actor : null, kind, id.slice(0, 64), JSON.stringify({ message })]
    );
  } catch {
    req.log.warn({ kind }, "Could not record rejected schema change");
  }
}
