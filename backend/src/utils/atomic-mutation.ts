import type { FastifyReply, FastifyRequest } from "fastify";
import { pool } from "../db/pool.js";
import { transactionContext } from "../db/transaction-context.js";

type MutationResult = { status: number; payload: unknown };
type MutationReply = {
  code(status: number): MutationReply;
  send(payload?: unknown): MutationResult;
};

/** Buffer the response until all related writes commit on the same connection. */
export function atomicMutation(handler: (req: FastifyRequest, reply: MutationReply) => Promise<MutationResult>) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> => {
    const client = await pool.connect();
    const effects: Array<() => Promise<unknown>> = [];
    let status = 200;
    const buffered: MutationReply = {
      code(value) { status = value; return buffered; },
      send(payload) { return { status, payload }; }
    };
    let result: MutationResult;
    try {
      await client.query("BEGIN");
      result = await transactionContext.run({ client, effects }, () => handler(req, buffered));
      await client.query("COMMIT");
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original error */ }
      throw error;
    } finally {
      client.release();
    }
    // A cache outage after commit cannot roll back a successfully saved record.
    for (const effect of effects) {
      try { await effect(); }
      catch { req.log.warn("Saved mutation; a post-commit cache refresh needs retry."); }
    }
    return reply.code(result.status).send(result.payload);
  };
}
