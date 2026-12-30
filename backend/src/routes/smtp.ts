import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { authenticate, requireRole } from "../plugins/auth.js";
import { query } from "../db/pool.js";
import { combineSmtpSettings, getSmtpConfig, publicSmtpSettings, saveSmtpConfig, smtpInput, smtpReady, SmtpProblem, verifySmtpConfig } from "../utils/smtp.js";

function failure(reply: FastifyReply, error: unknown) {
  if (!(error instanceof SmtpProblem)) return reply.code(500).send({ error: "SMTP settings are temporarily unavailable." });
  switch (error.kind) {
    case "invalid": return reply.code(400).send({ error: "Enter the SMTP host, username, password and sender email before enabling delivery." });
    case "dns": return reply.code(400).send({ error: "Use a valid, publicly reachable SMTP hostname." });
    case "tls_auth": return reply.code(422).send({ error: "SMTP verification failed. Check the port, TLS settings and sign-in details with your mail provider." });
    default: return reply.code(500).send({ error: "SMTP settings could not be read. No credentials were returned." });
  }
}

export async function smtpRoutes(app: FastifyInstance) {
  const access = {
    preHandler: [authenticate, requireRole(["admin"]), async (req: FastifyRequest, reply: FastifyReply) => {
      if (reply.sent) return;
      const active = await query(
        "SELECT 1 FROM users WHERE id = $1 AND status = 'active' AND role = 'admin'",
        [req.authUser?.sub]
      );
      if (!active.rowCount) reply.code(403).send({ error: "Only active administrators can manage SMTP." });
    }]
  };
  app.get("/api/admin/settings/smtp", access, async (_req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    try {
      const config = await getSmtpConfig();
      const history = await query<{ form_name: string; status: string; created_at: Date }>(
        "SELECT COALESCE(s.form_name_snapshot, 'Form') AS form_name, n.status, n.created_at " +
        "FROM form_notification_logs n LEFT JOIN form_submissions s ON s.id=n.submission_id " +
        "WHERE n.status IN ('smtp_pending','smtp_sent','smtp_failed','smtp_off') ORDER BY n.id DESC LIMIT 15"
      );
      return reply.send({ settings: publicSmtpSettings(config), history: history.rows });
    } catch (error) { return failure(reply, error); }
  });
  app.put("/api/admin/settings/smtp", access, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const parsed = smtpInput.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Check the SMTP hostname, port, username and sender email." });
    try {
      const previous = await getSmtpConfig();
      const config = combineSmtpSettings(parsed.data, previous);
      await saveSmtpConfig(config);
      return reply.send({ settings: publicSmtpSettings(config) });
    } catch (error) { return failure(reply, error); }
  });
  app.post("/api/admin/settings/smtp/verify", { ...access, config: { rateLimit: { max: 4, timeWindow: "1 minute" } } }, async (_req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    try {
      const config = await getSmtpConfig();
      if (!smtpReady(config)) throw new SmtpProblem("invalid");
      await verifySmtpConfig(config);
      return reply.send({ verified: true });
    } catch (error) { return failure(reply, error); }
  });
}
