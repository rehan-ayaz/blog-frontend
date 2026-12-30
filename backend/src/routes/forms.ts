import { escapeCsvCell } from "../utils/csv.js";
import { contactFormLookup, contactFormSettingKey, isContactProtected, readContactFormSelection, type ContactFormSelection } from "../contact-form-selection.js";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import sanitizeHtml from "sanitize-html";
import { sanitizeBlogHtml } from "../utils/sanitize.js";
import { FORM_FIELD_TYPES, conditionsSchema, fieldKeySchema, fieldNameSchema, fieldOptionSchema, fieldStyleSchema, fieldValidationSchema, fileFieldTypes, formNotificationsSchema, formSettingsSchema, formStyleSchema, safeFormRedirect, savedDefault, validateSubmittedValue } from "../form-validation.js";
import { z } from "zod";
import { cache } from "../cache/redis.js";
import { corsOriginList, env } from "../config/env.js";
import { DEFAULT_FORM_EMAIL_TEMPLATE, formEmailTemplateKey, formEmailTemplateSchema, renderFormEmail, emailSafeFormData, type EmailBrand } from "../utils/form-email-template.js";
import { pool, query } from "../db/pool.js";
import { recaptchaTokenInput, type Recaptcha } from "../google/recaptcha.js";
import { authenticate, requireRole } from "../plugins/auth.js";
import { safeReplyTo, splitRecipientList } from "../utils/smtp.js";
import { sendLoggedFormNotifications } from "../utils/form-notification-delivery.js";
import { hasActiveSiteEmail } from "../utils/email-profiles.js";
import { claimReplyQuota, emailOutboxInstalled, enqueueSiteEmail, visitorReply } from "../utils/site-email-outbox.js";
import {
  uploadRequest, uploadTicket, fileLimit
} from "../utils/upload-contracts.js";
import { scanUpload, UploadSecurityError, verifyUpload, type UploadScanner } from "../utils/upload-security.js";
import { formOwner, startPrivateFormUpload, finishPrivateFormChunk, storeLegacyFormUpload, allowedFormFile, validatedFormGrant, claimFormUpload, getPrivateFormUpload } from "../utils/private-form-uploads.js";

const LAYOUT_TYPES = new Set(["html", "heading", "paragraph", "divider", "pagebreak", "recaptcha"]);

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]+/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || `form-${Date.now()}`;
}

function escapeXml(val: unknown): string {
  const s = val === undefined || val === null ? "" : Array.isArray(val) ? val.join("; ") : String(val);
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function interpolateTemplate(tpl: string, data: Record<string, unknown>): string {
  return tpl.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, key: string) => {
    const v = data[key];
    if (v === undefined || v === null) return "";
    return Array.isArray(v) ? v.join(", ") : String(v);
  });
}

function evaluateServerConditions(
  conditions: { enabled?: boolean; logic?: string; action?: string; rules?: Array<{ field_key: string; operator: string; value?: string }> } | undefined,
  valuesByName: Record<string, unknown>,
  fieldsByKey: Map<string, { name: string }>
): boolean {
  if (!conditions?.enabled || !conditions.rules || conditions.rules.length === 0) return true;
  const results = conditions.rules.map((rule) => {
    const target = fieldsByKey.get(rule.field_key);
    const raw = target ? valuesByName[target.name] : valuesByName[rule.field_key];
    const str = raw === undefined || raw === null ? "" : Array.isArray(raw) ? raw.join(", ") : String(raw).trim();
    const lhs = str.toLowerCase();
    const rhs = (rule.value ?? "").trim().toLowerCase();
    switch (rule.operator) {
      case "equals": return lhs === rhs;
      case "not_equals": return lhs !== rhs;
      case "contains": return lhs.includes(rhs);
      case "not_empty": return lhs.length > 0;
      case "empty": return lhs.length === 0;
      case "gt": return Number(lhs) > Number(rhs);
      case "lt": return Number(lhs) < Number(rhs);
      default: return false;
    }
  });
  return conditions.logic === "OR" ? results.some(Boolean) : results.every(Boolean);
}

const StepSchema = z.strictObject({
  step_key: fieldKeySchema,
  title: z.string().max(255).default("Step"),
  description: z.string().max(500).default(""),
  sort_order: z.number().int().min(0).default(0),
  conditions: conditionsSchema
});

const FieldSchema = z.strictObject({
  field_key: fieldKeySchema,
  step_key: fieldKeySchema.default("step-1"),
  type: z.enum(FORM_FIELD_TYPES),
  label: z.string().max(255).default(""),
  name: fieldNameSchema,
  placeholder: z.string().max(255).default(""),
  default_value: z.string().max(2000).default(""),
  description: z.string().max(1000).default(""),
  help_text: z.string().max(500).default(""),
  required: z.boolean().default(false),
  visible: z.boolean().default(true),
  disabled: z.boolean().default(false),
  readonly: z.boolean().default(false),
  css_class: z.string().max(255).default(""),
  col_span: z.number().int().min(3).max(12).default(12),
  alignment: z.enum(["left", "center", "right"]).default("left"),
  sort_order: z.number().int().min(0).default(0),
  validation: fieldValidationSchema,
  options: z.array(fieldOptionSchema).max(100).refine(opts => new Set(opts.map(o => o.value)).size === opts.length).default([]),
  style: fieldStyleSchema,
  conditions: conditionsSchema,
  html_content: z.string().max(20000).default("")
});

const FormCreateSchema = z.strictObject({
  name: z.string().min(2).max(255),
  slug: z.string().max(255).optional(),
  description: z.string().max(1000).default(""),
  status: z.enum(["published", "draft"]).default("draft")
});

const FormSaveSchema = z.strictObject({
  name: z.string().min(2).max(255),
  slug: z.string().min(2).max(255),
  description: z.string().max(1000).default(""),
  status: z.enum(["published", "draft"]),
  settings: formSettingsSchema,
  styling: formStyleSchema,
  notifications: formNotificationsSchema,
  steps: z.array(StepSchema).min(1).max(30),
  fields: z.array(FieldSchema).max(250)
}).refine(form => {
  const steps = new Set(form.steps.map(s => s.step_key));
  const keys = new Set(form.fields.map(f => f.field_key));
  return steps.size === form.steps.length && keys.size === form.fields.length &&
    new Set(form.fields.map(f => f.name)).size === form.fields.length &&
    form.fields.every(f => steps.has(f.step_key) && f.type !== "password" &&
      (f.conditions.rules ?? []).every(rule => keys.has(rule.field_key) && rule.field_key !== f.field_key)) &&
    form.steps.every(step => (step.conditions.rules ?? []).every(rule => keys.has(rule.field_key)));
}, "Fields and steps must be unique and valid.");

const SubmissionFileSchema = z.strictObject({
  field_name: fieldNameSchema, file_name: z.string().min(1).max(200),
  mime_type: z.string().max(100), file_size: z.number().int().positive().max(fileLimit),
  file_url: z.string().max(255), upload_ticket: uploadTicket.optional()
});
const SubmissionValue = z.union([z.string().max(500000), z.number().finite(), z.boolean(), z.null(), z.array(z.string().max(500)).max(100)]);
const FormSubmissionSchema = z.strictObject({
  data: z.record(fieldNameSchema, SubmissionValue).refine(v => Object.keys(v).length <= 250).default({}),
  files: z.array(SubmissionFileSchema).max(25).default([]),
  honeypot: z.string().max(2000).optional(), recaptchaToken: recaptchaTokenInput
});

async function emailTemplateSettings() {
  const { rows } = await query<{ key: string; value: unknown }>("SELECT key,value FROM settings WHERE key=ANY($1::text[]) AND is_encrypted=FALSE", [[formEmailTemplateKey, "site_title", "logo_url"]]);
  const settings = Object.fromEntries(rows.map(r => [r.key, r.value]));
  const parsed = formEmailTemplateSchema.safeParse(settings[formEmailTemplateKey] ?? {});
  const brand: EmailBrand = { siteName: typeof settings.site_title === "string" ? settings.site_title : "ContentFlow", logo: typeof settings.logo_url === "string" ? settings.logo_url : undefined, siteUrl: env.NEXT_PUBLIC_SITE_URL };
  return { template: parsed.success ? parsed.data : DEFAULT_FORM_EMAIL_TEMPLATE, brand };
}

export async function formsRoutes(app: FastifyInstance, opts: { recaptcha?: Recaptcha; scanner?: UploadScanner } = {}): Promise<void> {
  app.get("/api/admin/forms/email-template", { preHandler:[authenticate,requireRole(["admin"])] }, async (_req,reply) => {
    const [config, forms] = await Promise.all([emailTemplateSettings(), query<{id:number;name:string}>("SELECT id,name FROM forms ORDER BY name LIMIT 250")]);
    return reply.header("Cache-Control","no-store").send({ ...config, forms:forms.rows });
  });
  app.put("/api/admin/forms/email-template", { preHandler:[authenticate,requireRole(["admin"])] }, async (req,reply) => {
    const origin = req.headers.origin;
    if (req.headers["sec-fetch-site"] === "cross-site" || (origin && !corsOriginList.includes(origin) && origin !== new URL(env.NEXT_PUBLIC_SITE_URL).origin)) return reply.code(403).send({error:"Use the ContentFlow admin panel to manage email templates."});
    const parsed = formEmailTemplateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({error:"Invalid email template settings."});
    await query("INSERT INTO settings(key,value,is_encrypted,updated_at) VALUES($1,$2::jsonb,FALSE,NOW()) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,is_encrypted=FALSE,updated_at=NOW()", [formEmailTemplateKey,JSON.stringify(parsed.data)]);
    return reply.send({template:parsed.data});
  });
  // Admin: list forms with search, filter, sort, pagination & submission counts
  app.get("/api/admin/forms", { preHandler: [authenticate, requireRole(["admin", "editor"])] }, async (req, reply) => {
    const q = req.query as {
      search?: string;
      status?: string;
      sort?: string;
      dir?: string;
      page?: string;
      limit?: string;
    };
    const page = Math.max(1, Number(q.page ?? 1) || 1);
    const limit = Math.min(50, Math.max(1, Number(q.limit ?? 10) || 10));
    const offset = (page - 1) * limit;

    const whereParts: string[] = [];
    const params: unknown[] = [];
    let idx = 1;

    if (q.status && q.status !== "all") {
      whereParts.push(`f.status = $${idx++}`);
      params.push(q.status);
    }
    if (q.search?.trim()) {
      whereParts.push(`(f.name ILIKE $${idx} OR f.form_uid ILIKE $${idx} OR f.slug ILIKE $${idx})`);
      params.push(`%${q.search.trim()}%`);
      idx++;
    }

    const whereSql = whereParts.length ? `WHERE ${whereParts.join(" AND ")}` : "";
    const sortCol = q.sort === "name" ? "f.name" : q.sort === "created" ? "f.created_at" : "f.updated_at";
    const sortDir = q.dir === "asc" ? "ASC" : "DESC";

    const [rowsRes, countRes, countsRes] = await Promise.all([
      query(
        `SELECT f.*, COUNT(fs.id)::int AS submission_count
         FROM forms f
         LEFT JOIN form_submissions fs ON fs.form_id = f.id
         ${whereSql}
         GROUP BY f.id
         ORDER BY ${sortCol} ${sortDir}, f.id ASC
         LIMIT $${idx} OFFSET $${idx + 1}`,
        [...params, limit, offset]
      ),
      query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM forms f ${whereSql}`, params),
      query<{ status: string; cnt: number }>(`SELECT status, COUNT(*)::int AS cnt FROM forms GROUP BY status`)
    ]);

    const counts = { all: 0, published: 0, draft: 0 };
    for (const r of countsRes.rows) {
      counts.all += r.cnt;
      if (r.status === "published") counts.published = r.cnt;
      if (r.status === "draft") counts.draft = r.cnt;
    }

    return reply.send({
      items: rowsRes.rows,
      total: countRes.rows[0]?.total ?? 0,
      counts
    });
  });

  // Admin: create new form
  app.post(
    "/api/admin/forms",
    { preHandler: [authenticate, requireRole(["admin", "editor"])] },
    async (req, reply) => {
      const parsed = FormCreateSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid form input" });
      const d = parsed.data;
      const baseSlug = slugify(d.slug?.trim() || d.name);

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const existing = await client.query("SELECT id FROM forms WHERE slug = $1", [baseSlug]);
        const finalSlug = (existing.rowCount ?? 0) > 0 ? `${baseSlug}-${Date.now().toString().slice(-4)}` : baseSlug;
        const formUid = `CF-${Math.floor(1000 + Math.random() * 9000)}-${Date.now().toString().slice(-3)}`;

        const inserted = await client.query<{ id: number }>(
          `INSERT INTO forms (form_uid, name, slug, description, status)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [formUid, d.name.trim(), finalSlug, d.description.trim(), d.status]
        );
        const formId = inserted.rows[0]!.id;
        await client.query(
          `INSERT INTO form_steps (form_id, step_key, title, description, sort_order)
           VALUES ($1, 'step-1', 'Step 1', '', 0)`,
          [formId]
        );
        await client.query("COMMIT");
        await cache.bumpVersion();
        return reply.code(201).send({ form: inserted.rows[0] });
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  );

  // List admin form submissions.
  app.get("/api/admin/forms/submissions", { preHandler: [authenticate, requireRole(["admin", "editor"])] }, async (req, reply) => {
    const q = req.query as {
      form_id?: string;
      status?: string;
      search?: string;
      date_from?: string;
      date_to?: string;
      page?: string;
      limit?: string;
    };
    const page = Math.max(1, Number(q.page ?? 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(q.limit ?? 20) || 20));
    const offset = (page - 1) * limit;

    const whereParts: string[] = [];
    const params: unknown[] = [];
    let idx = 1;

    if (q.form_id && q.form_id !== "all") {
      whereParts.push(`fs.form_id = $${idx++}`);
      params.push(Number(q.form_id));
    }
    if (q.status && q.status !== "all") {
      whereParts.push(`fs.status = $${idx++}`);
      params.push(q.status);
    }
    if (q.date_from) {
      whereParts.push(`fs.created_at >= $${idx++}::date`);
      params.push(q.date_from);
    }
    if (q.date_to) {
      whereParts.push(`fs.created_at < ($${idx++}::date + INTERVAL '1 day')`);
      params.push(q.date_to);
    }
    if (q.search?.trim()) {
      whereParts.push(`(fs.form_name_snapshot ILIKE $${idx} OR fs.data::text ILIKE $${idx})`);
      params.push(`%${q.search.trim()}%`);
      idx++;
    }

    const whereSql = whereParts.length ? `WHERE ${whereParts.join(" AND ")}` : "";

    const [itemsRes, totalRes] = await Promise.all([
      query(
        `SELECT fs.*,
           COALESCE((SELECT json_agg(fsf.*) FROM form_submission_files fsf WHERE fsf.submission_id = fs.id), '[]'::json) AS files
         FROM form_submissions fs
         ${whereSql}
         ORDER BY fs.created_at DESC
         LIMIT $${idx} OFFSET $${idx + 1}`,
        [...params, limit, offset]
      ),
      query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM form_submissions fs ${whereSql}`, params)
    ]);

    return reply.send({ items: itemsRes.rows, total: totalRes.rows[0]?.total ?? 0 });
  });

  // Admin: export submissions CSV or Excel (.xls SpreadsheetML)
  app.get("/api/admin/forms/submissions/export", { preHandler: [authenticate, requireRole(["admin", "editor"])] }, async (req, reply) => {
    const q = req.query as { form_id?: string; format?: string };
    const whereSql = q.form_id && q.form_id !== "all" ? "WHERE fs.form_id = $1" : "";
    const params = q.form_id && q.form_id !== "all" ? [Number(q.form_id)] : [];

    const rowsRes = await query<{
      id: number;
      form_uid_snapshot: string;
      form_name_snapshot: string;
      status: string;
      ip_address: string;
      created_at: string;
      data: Record<string, unknown>;
    }>(
      `SELECT id, form_uid_snapshot, form_name_snapshot, status, ip_address, created_at, data
       FROM form_submissions fs ${whereSql} ORDER BY created_at DESC LIMIT 5000`,
      params
    );

    const dynamicKeys = Array.from(
      new Set(rowsRes.rows.flatMap((r) => Object.keys(r.data || {})))
    );
    const headers = ["Submission ID", "Form ID", "Form Name", "Status", "IP Address", "Submitted At", ...dynamicKeys];

    if (q.format === "xls") {
      const xmlRows = [
        `<Row>${headers.map((h) => `<Cell><Data ss:Type="String">${escapeXml(h)}</Data></Cell>`).join("")}</Row>`,
        ...rowsRes.rows.map((r) => {
          const cells = [
            r.id,
            r.form_uid_snapshot,
            r.form_name_snapshot,
            r.status,
            r.ip_address,
            new Date(r.created_at).toISOString(),
            ...dynamicKeys.map((k) => r.data?.[k] ?? "")
          ];
          return `<Row>${cells.map((c) => `<Cell><Data ss:Type="String">${escapeXml(c)}</Data></Cell>`).join("")}</Row>`;
        })
      ].join("");

      const workbook = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Worksheet ss:Name="Submissions"><Table>${xmlRows}</Table></Worksheet></Workbook>`;
      reply.header("Content-Type", "application/vnd.ms-excel; charset=utf-8");
      reply.header("Content-Disposition", `attachment; filename="form-submissions-${Date.now()}.xls"`);
      return reply.send(workbook);
    }

    const csvLines = [
      headers.map(escapeCsvCell).join(","),
      ...rowsRes.rows.map((r) =>
        [
          r.id,
          r.form_uid_snapshot,
          r.form_name_snapshot,
          r.status,
          r.ip_address,
          new Date(r.created_at).toISOString(),
          ...dynamicKeys.map((k) => r.data?.[k] ?? "")
        ]
          .map(escapeCsvCell)
          .join(",")
      )
    ].join("\r\n");

    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("Content-Disposition", `attachment; filename="form-submissions-${Date.now()}.csv"`);
    return reply.send(csvLines);
  });

  app.patch(
    "/api/admin/forms/submissions/:subId/status",
    { preHandler: [authenticate, requireRole(["admin", "editor"])] },
    async (req, reply) => {
      const { subId } = req.params as { subId: string };
      const parsed = z.strictObject({ status: z.enum(["read", "unread"]) }).safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid status" });
      await query("UPDATE form_submissions SET status = $1 WHERE id = $2", [parsed.data.status, Number(subId)]);
      return reply.send({ ok: true });
    }
  );

  app.delete(
    "/api/admin/forms/submissions/:subId",
    { preHandler: [authenticate, requireRole(["admin", "editor"])] },
    async (req, reply) => {
      const { subId } = req.params as { subId: string };
      await query("DELETE FROM form_submissions WHERE id = $1", [Number(subId)]);
      return reply.send({ ok: true });
    }
  );

  app.post(
    "/api/admin/forms/submissions/bulk-delete",
    { preHandler: [authenticate, requireRole(["admin", "editor"])] },
    async (req, reply) => {
      const parsed = z.object({ ids: z.array(z.number().int().positive().max(2147483647)).min(1).max(1000) }).safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid submission IDs" });
      await query("DELETE FROM form_submissions WHERE id = ANY($1::int[])", [parsed.data.ids]);
      return reply.send({ ok: true });
    }
  );

  // Admin: get full form for builder
  app.get("/api/admin/forms/:id", { preHandler: [authenticate, requireRole(["admin", "editor"])] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const formId = Number(id);
    if (!Number.isInteger(formId) || formId <= 0) return reply.code(400).send({ error: "Invalid form ID" });

    const [formRes, stepsRes, fieldsRes, subCountRes] = await Promise.all([
      query("SELECT * FROM forms WHERE id = $1 LIMIT 1", [formId]),
      query("SELECT * FROM form_steps WHERE form_id = $1 ORDER BY sort_order ASC, id ASC", [formId]),
      query("SELECT * FROM form_fields WHERE form_id = $1 ORDER BY sort_order ASC, id ASC", [formId]),
      query<{ cnt: number }>("SELECT COUNT(*)::int AS cnt FROM form_submissions WHERE form_id = $1", [formId])
    ]);

    if (!formRes.rows[0]) return reply.code(404).send({ error: "Form not found" });
    return reply.send({
      form: formRes.rows[0],
      steps: stepsRes.rows,
      fields: fieldsRes.rows,
      submission_count: subCountRes.rows[0]?.cnt ?? 0
    });
  });

  // Admin: transactional save of form, steps, fields, settings, styling & notifications
  app.put(
    "/api/admin/forms/:id",
    { preHandler: [authenticate, requireRole(["admin", "editor"])] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const formId = Number(id);
      const parsed = FormSaveSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid form payload", details: parsed.error.flatten() });
      }
      const d = parsed.data;
      const cleanSlug = slugify(d.slug);
      const securityFields = d.fields.filter(field => field.type === "recaptcha");
      if (securityFields.length > 1 || securityFields.some(field => !field.visible || field.disabled || field.readonly || !field.required || field.conditions.enabled === true)) {
        return reply.code(400).send({ error: "Use one visible, required and unconditional reCAPTCHA field per form." });
      }
      if (d.notifications.admin_enabled === true &&
          typeof d.notifications.admin_emails === "string" && d.notifications.admin_emails.trim() &&
          !splitRecipientList(d.notifications.admin_emails).valid) {
        return reply.code(400).send({ error: "Enter up to 10 valid notification email addresses, separated by commas." });
      }
      if (d.notifications.user_delivery_enabled === true &&
          (d.notifications.user_enabled !== true || typeof d.notifications.user_email_field !== "string" ||
           !d.fields.some((f) => f.type === "email" && f.visible && !f.disabled && !f.readonly && f.name === d.notifications.user_email_field))) {
        return reply.code(400).send({ error: "Choose a visible email field for visitor acknowledgements." });
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const dup = await client.query("SELECT id FROM forms WHERE slug = $1 AND id <> $2", [cleanSlug, formId]);
        if ((dup.rowCount ?? 0) > 0) {
          await client.query("ROLLBACK");
          return reply.code(409).send({ error: "Another form already uses this slug." });
        }

        const outboxFields = ["admin_enabled", "admin_emails", "admin_subject", "admin_message", "reply_to",
          "user_delivery_enabled", "user_enabled", "user_email_field"] as const;
        const current = await client.query<{ notifications: Record<string, unknown> | null }>(
          "SELECT notifications FROM forms WHERE id=$1 FOR UPDATE", [formId]
        );
        if (!current.rows[0]) {
          await client.query("ROLLBACK");
          return reply.code(404).send({ error: "Form not found" });
        }
        const existing = current.rows[0].notifications ?? {};
        const mailSettings = (value: Record<string, unknown>) => {
          const admin = value.admin_enabled === true && Boolean(splitRecipientList(value.admin_emails).recipients.length);
          const visitor = value.user_delivery_enabled === true && value.user_enabled === true;
          return outboxFields.map((key) => key === "admin_enabled" ? admin
            : key === "user_enabled" || key === "user_delivery_enabled" ? visitor
            : key === "user_email_field" ? visitor ? String(value[key] ?? "") : ""
            : admin ? String(value[key] ?? "") : "");
        };
        if (JSON.stringify(mailSettings(existing)) !== JSON.stringify(mailSettings(d.notifications))) {
          const activeAdmin = await client.query("SELECT 1 FROM users WHERE id=$1 AND status='active' AND role = 'admin'",
            [req.authUser?.sub]);
          if (!activeAdmin.rowCount) {
            await client.query("ROLLBACK");
            return reply.code(403).send({ error: "Only active administrators can change form email delivery settings." });
          }
        }

        const upd = await client.query(
          `UPDATE forms
           SET name = $1, slug = $2, description = $3, status = $4,
               settings = $5::jsonb, styling = $6::jsonb, notifications = $7::jsonb,
               updated_at = NOW()
           WHERE id = $8 RETURNING *`,
          [
            d.name.trim(),
            cleanSlug,
            d.description.trim(),
            d.status,
            JSON.stringify(d.settings),
            JSON.stringify(d.styling),
            JSON.stringify(d.notifications),
            formId
          ]
        );
        if (!upd.rows[0]) {
          await client.query("ROLLBACK");
          return reply.code(404).send({ error: "Form not found" });
        }

        await client.query("DELETE FROM form_steps WHERE form_id = $1", [formId]);
        await client.query("DELETE FROM form_fields WHERE form_id = $1", [formId]);

        for (let i = 0; i < d.steps.length; i++) {
          const st = d.steps[i]!;
          await client.query(
            `INSERT INTO form_steps (form_id, step_key, title, description, sort_order, conditions)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
            [formId, st.step_key, st.title.trim(), st.description, i, JSON.stringify(st.conditions)]
          );
        }

        for (let i = 0; i < d.fields.length; i++) {
          const fl = d.fields[i]!;
          const safeHtml = fl.html_content ? sanitizeBlogHtml(fl.html_content) : "";
          await client.query(
            `INSERT INTO form_fields (
               form_id, step_key, field_key, type, label, name, placeholder, default_value,
               description, help_text, required, visible, disabled, readonly, css_class,
               col_span, alignment, sort_order, validation, options, style, conditions, html_content
             ) VALUES (
               $1,$2,$3,$4,$5,$6,$7,$8,
               $9,$10,$11,$12,$13,$14,$15,
               $16,$17,$18,$19::jsonb,$20::jsonb,$21::jsonb,$22::jsonb,$23
             )`,
            [
              formId,
              fl.step_key,
              fl.field_key,
              fl.type,
              fl.label,
              fl.name,
              fl.placeholder,
              fl.default_value,
              fl.description,
              fl.help_text,
              fl.required,
              fl.visible,
              fl.disabled,
              fl.readonly,
              fl.css_class,
              fl.col_span,
              fl.alignment,
              i,
              JSON.stringify(fl.validation),
              JSON.stringify(fl.options),
              JSON.stringify(fl.style),
              JSON.stringify(fl.conditions),
              safeHtml
            ]
          );
        }

        await client.query("COMMIT");
        await cache.bumpVersion();
        return reply.send({ form: upd.rows[0] });
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  );

  // Admin: duplicate form
  app.post(
    "/api/admin/forms/:id/duplicate",
    { preHandler: [authenticate, requireRole(["admin", "editor"])] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const sourceId = Number(id);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const src = await client.query("SELECT * FROM forms WHERE id = $1 LIMIT 1", [sourceId]);
        if (!src.rows[0]) {
          await client.query("ROLLBACK");
          return reply.code(404).send({ error: "Form not found" });
        }
        const f = src.rows[0];
        const suffix = Date.now().toString().slice(-4);
        const newForm = await client.query<{ id: number }>(
          `INSERT INTO forms (form_uid, name, slug, description, status, settings, styling, notifications)
           VALUES ($1, $2, $3, $4, 'draft', $5::jsonb, $6::jsonb, $7::jsonb) RETURNING *`,
          [
            `CF-${suffix}`,
            `${f.name} (Copy)`,
            `${f.slug}-copy-${suffix}`,
            f.description,
            JSON.stringify(f.settings),
            JSON.stringify(f.styling),
            JSON.stringify({ ...(f.notifications ?? {}), admin_enabled: false, admin_emails: "", user_delivery_enabled: false })
          ]
        );
        const newId = newForm.rows[0]!.id;

        const steps = await client.query("SELECT * FROM form_steps WHERE form_id = $1 ORDER BY sort_order ASC", [sourceId]);
        for (const st of steps.rows) {
          await client.query(
            `INSERT INTO form_steps (form_id, step_key, title, description, sort_order, conditions)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
            [newId, st.step_key, st.title, st.description, st.sort_order, JSON.stringify(st.conditions)]
          );
        }

        const fields = await client.query("SELECT * FROM form_fields WHERE form_id = $1 ORDER BY sort_order ASC", [sourceId]);
        for (const fl of fields.rows) {
          await client.query(
            `INSERT INTO form_fields (
               form_id, step_key, field_key, type, label, name, placeholder, default_value,
               description, help_text, required, visible, disabled, readonly, css_class,
               col_span, alignment, sort_order, validation, options, style, conditions, html_content
             ) VALUES (
               $1,$2,$3,$4,$5,$6,$7,$8,
               $9,$10,$11,$12,$13,$14,$15,
               $16,$17,$18,$19::jsonb,$20::jsonb,$21::jsonb,$22::jsonb,$23
             )`,
            [
              newId,
              fl.step_key,
              fl.field_key,
              fl.type,
              fl.label,
              fl.name,
              fl.placeholder,
              fl.default_value,
              fl.description,
              fl.help_text,
              fl.required,
              fl.visible,
              fl.disabled,
              fl.readonly,
              fl.css_class,
              fl.col_span,
              fl.alignment,
              fl.sort_order,
              JSON.stringify(fl.validation),
              JSON.stringify(fl.options),
              JSON.stringify(fl.style),
              JSON.stringify(fl.conditions),
              fl.html_content
            ]
          );
        }

        await client.query("COMMIT");
        return reply.code(201).send({ form: newForm.rows[0] });
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
  );

  // Admin: quick publish / unpublish
  app.patch(
    "/api/admin/forms/:id/status",
    { preHandler: [authenticate, requireRole(["admin", "editor"])] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const parsed = z.strictObject({ status: z.enum(["published", "draft"]) }).safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid status" });
      await query("UPDATE forms SET status = $1, updated_at = NOW() WHERE id = $2", [parsed.data.status, Number(id)]);
      await cache.bumpVersion();
      return reply.send({ ok: true });
    }
  );

  // Admin: delete form (preserves submissions via ON DELETE SET NULL)
  app.delete(
    "/api/admin/forms/:id",
    { preHandler: [authenticate, requireRole(["admin", "editor"])] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      await query("DELETE FROM forms WHERE id = $1", [Number(id)]);
      await cache.bumpVersion();
      return reply.send({ ok: true });
    }
  );

  // Public: get published form by slug
  async function currentContactSelection(): Promise<ContactFormSelection> {
    const res = await query<{ value: unknown }>("SELECT value FROM settings WHERE key = $1 AND is_encrypted = FALSE LIMIT 1", [contactFormSettingKey]);
    return readContactFormSelection(res.rows[0]?.value);
  }

  // Share the existing published-only form projection for both lookup paths.
  async function publishedFormPayload(lookup: { id: number } | { slug: string }, selection: ContactFormSelection) {
    const byId = "id" in lookup;
    const formRes = await query<{ id: number; slug: string; settings: Record<string, unknown>; [key: string]: unknown }>(
      `SELECT id, form_uid, name, slug, description, status, settings, styling, created_at, updated_at,
              (SELECT s.value FROM public.settings s WHERE s.key='listing_seo:form:'||forms.id) AS seo_controls
       FROM forms WHERE ${byId ? "id" : "slug"} = $1 AND status = 'published' LIMIT 1`,
      [byId ? lookup.id : lookup.slug]
    );
    if (!formRes.rows[0]) return null;
    const form = formRes.rows[0];
    const [stepsRes, fieldsRes] = await Promise.all([
      query("SELECT * FROM form_steps WHERE form_id = $1 ORDER BY sort_order ASC, id ASC", [form.id]),
      query("SELECT * FROM form_fields WHERE form_id = $1 ORDER BY sort_order ASC, id ASC", [form.id])
    ]);
    // Apply the existing contact verification policy to the selected form on every public rendering.
    const settings = isContactProtected(form, selection) ? { ...form.settings, captcha_enabled: true } : form.settings;
    return { form: { ...form, settings }, steps: stepsRes.rows, fields: fieldsRes.rows };
  }

  app.get("/api/forms/contact/current", async (_req, reply) => {
    const selection = await currentContactSelection();
    const lookup = contactFormLookup(selection);
    const payload = lookup ? await publishedFormPayload(lookup, selection) : null;
    return payload ? reply.header("Cache-Control", "no-store").send(payload) : reply.code(404).send({ error: "Form not found" });
  });

  app.get("/api/forms/:slug", async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const payload = await publishedFormPayload({ slug }, await currentContactSelection());
    if (!payload) return reply.code(404).send({ error: "Form not found" });
    return reply.send(payload);
  });

  // Public: secure file/image upload for form submissions
  // Public uploads are first privately staged, inspected and sealed with a one-use proof.
  const scanner = opts.scanner ?? scanUpload;
  const attachmentRequest = uploadRequest.extend({ field_name: fieldNameSchema }).strict();
  const uploadChunk = z.strictObject({offset:z.number().int().min(0).max(fileLimit),data:z.string().min(4).max(1_400_000)});
  const uploadError = (reply: import("fastify").FastifyReply, error: unknown) => {
    if (error instanceof UploadSecurityError) return reply.code(error.status).send({error:error.message});
    throw error;
  };
  app.post("/api/forms/:slug/upload/start", {config:{rateLimit:{max:12,timeWindow:"1 minute"}}}, async(req,reply)=>{
    const {slug}=req.params as {slug:string};
    const parsed=attachmentRequest.safeParse(req.body);
    if(!parsed.success)return reply.code(400).send({error:"Invalid upload request."});
    const d=parsed.data;
    try{return reply.code(201).send(await startPrivateFormUpload(formOwner(req),slug,d.field_name,d.filename,d.content_type,d.file_size));}
    catch(error){return uploadError(reply,error);}
  });
  app.patch("/api/forms/:slug/upload/:uploadId", {bodyLimit:1_500_000,config:{rateLimit:{max:75,timeWindow:"1 minute"}}}, async(req,reply)=>{
    const {slug,uploadId}=req.params as {slug:string;uploadId:string};
    const parsed=uploadChunk.safeParse(req.body);
    if(!parsed.success)return reply.code(400).send({error:"Invalid upload chunk."});
    const bytes=Buffer.from(parsed.data.data,"base64");
    if(bytes.toString("base64")!==parsed.data.data)return reply.code(400).send({error:"Invalid upload encoding."});
    try{
      const result=await finishPrivateFormChunk(formOwner(req),slug,uploadId,parsed.data.offset,bytes,scanner);
      if("error" in result)return reply.code(result.statusCode ?? 400).send({error:result.error});
      return reply.code("upload" in result?201:200).send(result);
    }catch(error){return uploadError(reply,error);}
  });
  // Compatibility for older local clients; no content ever enters the public directory.
  app.post("/api/forms/:slug/upload",{bodyLimit:14_100_000,config:{rateLimit:{max:8,timeWindow:"1 minute"}}},async(req,reply)=>{
    const {slug}=req.params as {slug:string};
    const parsed=z.strictObject({field_name:fieldNameSchema,filename:z.string().min(1).max(200),data_url:z.string().min(10).max(14_000_000),max_size_mb:z.number().min(0.1).max(10).optional()}).safeParse(req.body);
    if(!parsed.success)return reply.code(400).send({error:"Invalid file payload."});
    const d=parsed.data;
    const match=/^data:([a-z0-9.+/-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(d.data_url);
    if(!match)return reply.code(400).send({error:"Invalid file encoding."});
    const bytes=Buffer.from(match[2]!,"base64");
    if(bytes.toString("base64")!==match[2])return reply.code(400).send({error:"Invalid file encoding."});
    try{return reply.code(201).send(await storeLegacyFormUpload(formOwner(req),slug,d.field_name,d.filename,match[1]!.toLowerCase(),bytes,scanner));}
    catch(error){return uploadError(reply,error);}
  });
  app.post("/api/forms/:slug/upload/token", async(_req,reply)=>reply.code(410).send({error:"Use the secure form uploader. Refresh the page."}));
  app.post("/api/forms/:slug/upload/complete", async(_req,reply)=>reply.code(410).send({error:"Use the secure form uploader. Refresh the page."}));

  const downloadAttachment=(reply:import("fastify").FastifyReply,name:string,bytes:Buffer)=>{
    return reply.header("Cache-Control","private, no-store")
      .header("X-Content-Type-Options","nosniff")
      .header("Content-Security-Policy","default-src 'none'; sandbox; frame-ancestors 'none'")
      .header("Content-Disposition","attachment; filename*=UTF-8''"+encodeURIComponent(name).replace(/['()*]/g,char=>"%"+char.charCodeAt(0).toString(16)))
      .type("application/octet-stream").send(bytes);
  };

  app.get("/api/admin/forms/files/:filename", {preHandler:[authenticate,requireRole(["admin","editor"])],config:{rateLimit:{max:45,timeWindow:"1 minute"}}},async(req,reply)=>{
    const {filename}=req.params as {filename:string};
    if(!/^[0-9a-f-]{36}\.[a-z0-9]{1,6}$/.test(filename))return reply.code(404).send({error:"Attachment not found."});
    const verified=await getPrivateFormUpload(filename);
    if(verified)return downloadAttachment(reply,verified.file_name,verified.content);
    return reply.code(404).send({error:"Attachment not found."});
  });
  app.get("/api/admin/forms/legacy-files/:filename",{preHandler:[authenticate,requireRole(["admin","editor"])],config:{rateLimit:{max:20,timeWindow:"1 minute"}}},async(req,reply)=>{
    const {filename}=req.params as {filename:string};
    if(!/^\d{13}-[a-z0-9-]{1,48}\.[a-z0-9]{1,6}$/.test(filename))return reply.code(404).send({error:"Attachment not found."});
    const file=(await query<{file_name:string;mime_type:string;file_size:number}>("SELECT file_name,mime_type,file_size FROM form_submission_files WHERE file_url=$1 LIMIT 1",["/uploads/forms/"+filename])).rows[0];
    if(!file||file.file_size>fileLimit)return reply.code(404).send({error:"Attachment not found."});
    const dir=path.resolve(process.cwd(),"../public/uploads/forms");
    const resolved=path.resolve(dir,filename);
    if(path.dirname(resolved)!==dir)return reply.code(404).send({error:"Attachment not found."});
    try{
      const stat=await fs.promises.stat(resolved);
      if(!stat.isFile()||stat.size>fileLimit)return reply.code(404).send({error:"Attachment not found."});
      const result=await verifyUpload(file.file_name,file.mime_type,await fs.promises.readFile(resolved),scanner);
      return downloadAttachment(reply,result.filename,result.bytes);
    }catch(error){if(error instanceof UploadSecurityError)return uploadError(reply,error);return reply.code(404).send({error:"Attachment unavailable."});}
  });

  // Public: submit published form
  app.post("/api/forms/:slug/submit", { config: { rateLimit: { max: (req: FastifyRequest) => (req.params as { slug?: string }).slug === "contact-inquiry" ? 12 : 120, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const formRes = await query<{
      id: number;
      form_uid: string;
      name: string;
      status: string;
      settings: Record<string, unknown>;
      notifications: Record<string, unknown>;
    }>("SELECT * FROM forms WHERE slug = $1 AND status = 'published' LIMIT 1", [slug]);
    const form = formRes.rows[0];
    if (!form) return reply.code(404).send({ error: "Form not found or unpublished" });

    const parsedSubmission = FormSubmissionSchema.safeParse(req.body ?? {});
    if (!parsedSubmission.success) return reply.code(400).send({ error: "Invalid form submission." });
    const body = parsedSubmission.data;

    const settings = form.settings ?? {};
    if (settings.honeypot_enabled && body.honeypot) {
      return reply.code(400).send({ error: "Spam check failed" });
    }
    if (settings.expires_at && typeof settings.expires_at === "string" && new Date(settings.expires_at) < new Date()) {
      return reply.code(403).send({ error: "This form is no longer accepting submissions." });
    }
    const subLimit = Number(settings.submission_limit ?? 0);
    if (subLimit > 0) {
      const cntRes = await query<{ cnt: number }>("SELECT COUNT(*)::int AS cnt FROM form_submissions WHERE form_id = $1", [form.id]);
      if ((cntRes.rows[0]?.cnt ?? 0) >= subLimit) {
        return reply.code(403).send({ error: "This form has reached its maximum submission limit." });
      }
    }
    if (settings.duplicate_protection) {
      const recent = await query(
        `SELECT id FROM form_submissions WHERE form_id = $1 AND ip_address = $2 AND created_at > NOW() - INTERVAL '60 seconds' LIMIT 1`,
        [form.id, req.ip]
      );
      if ((recent.rowCount ?? 0) > 0) {
        return reply.code(429).send({ error: "Duplicate submission detected. Please wait a moment before submitting again." });
      }
    }
    const fieldsRes = await query<{
      field_key: string;
      type: string;
      label: string;
      name: string;
      required: boolean;
      visible: boolean;
      disabled: boolean;
      readonly: boolean;
      default_value?: string;
      validation: Record<string, unknown>;
      options?: unknown;
      conditions: { enabled?: boolean; logic?: string; action?: string; rules?: Array<{ field_key: string; operator: string; value?: string }> };
    }>("SELECT * FROM form_fields WHERE form_id = $1 ORDER BY sort_order ASC", [form.id]);

    const explicitProtection = fieldsRes.rows.some(field => field.type === "recaptcha");
    if (explicitProtection && !opts.recaptcha) {
      return reply.code(503).send({ error: "Security verification is temporarily unavailable. Try again shortly." });
    }
    if (opts.recaptcha && (explicitProtection || slug === "contact-inquiry" || settings.captcha_enabled || isContactProtected({id: form.id, slug}, await currentContactSelection()))) {
      const token = recaptchaTokenInput.safeParse(body.recaptchaToken);
      if (!token.success) return reply.code(400).send({ error: "Security verification token is invalid." });
      const allowed = await opts.recaptcha.allow(reply, "contact", token.data, explicitProtection);
      if (!allowed) return;
    }

    const attachments = { success: true as const, data: body.files };
    const filesByField = new Map<string, typeof body.files>();
    const owner = formOwner(req);
    const grants: Array<NonNullable<ReturnType<typeof validatedFormGrant>>> = [];
    if (new Set(body.files.map(f => f.file_url)).size !== body.files.length ||
        body.files.reduce((sum, f) => sum + f.file_size, 0) > 25 * 1024 * 1024) {
      return reply.code(400).send({ error: "Invalid or oversized attachments." });
    }
    for (const file of body.files) {
      const field = fieldsRes.rows.find(f => f.name === file.field_name);
      const grant = validatedFormGrant(owner,slug,file);
      if (!field || !fileFieldTypes.has(field.type) || !field.visible || field.disabled || field.readonly || !grant) {
        return reply.code(400).send({ error: "An attachment could not be verified. Upload it again before submitting." });
      }
      grants.push(grant);
      const list = filesByField.get(file.field_name) ?? [];
      if (list.length >= (field.type === "multifile" ? 5 : 1) ||
          !allowedFormFile(field,file.file_name,file.mime_type,file.file_size) ||
          field.type === "image" && !file.mime_type.startsWith("image/")) {
        return reply.code(400).send({ error: "Attachment count, type or size is invalid." });
      }
      list.push(file);
      filesByField.set(file.field_name, list);
    }
    const rawData: Record<string, unknown> = Object.create(null);
    for (const field of fieldsRes.rows) {
      if (!field.visible || field.disabled || LAYOUT_TYPES.has(field.type)) continue;
      rawData[field.name] = field.readonly || field.type === "hidden" ? savedDefault(field)
        : fileFieldTypes.has(field.type)
          ? field.type === "multifile" ? (filesByField.get(field.name) ?? []).map(f => f.file_url) : filesByField.get(field.name)?.[0]?.file_url
          : body.data[field.name];
    }
    const fieldsByKey = new Map(fieldsRes.rows.map((f) => [f.field_key, { name: f.name }]));
    const cleanData: Record<string, unknown> = Object.create(null);
    const errors: Record<string, string> = Object.create(null);

    for (const fl of fieldsRes.rows) {
      if (LAYOUT_TYPES.has(fl.type)) continue;
      if (fl.type === "password") {
        if (fl.required) errors[fl.name]="This form cannot collect passwords.";
        continue; // Never store passwords submitted to generic forms, even on legacy forms.
      }
      const condVisible = !fl.conditions?.enabled || !fl.conditions.rules?.length
        ? true
        : fl.conditions.action === "hide"
          ? !evaluateServerConditions(fl.conditions, rawData, fieldsByKey)
          : fl.conditions.action === "show"
            ? evaluateServerConditions(fl.conditions, rawData, fieldsByKey)
            : true;
      if (!fl.visible || fl.disabled || !condVisible) {
        if (filesByField.has(fl.name)) errors[fl.name] = "Attachment belongs to a hidden or disabled field.";
        continue;
      }

      const isReq = fl.type !== "hidden" && (fl.required || (fl.conditions?.enabled && fl.conditions.action === "require" && evaluateServerConditions(fl.conditions, rawData, fieldsByKey)));
      const val = rawData[fl.name];
      const result = validateSubmittedValue(fl, val, Boolean(isReq));
      if (!result.ok) { errors[fl.name] = result.error; continue; }
      if (result.value === undefined) continue;
      if (fl.type === "signature" && typeof result.value === "string" && result.value !== "") {
        try {
          const encoded = result.value.slice("data:image/png;base64,".length);
          const bytes = Buffer.from(encoded, "base64");
          if (bytes.length > 500_000 || bytes.toString("base64") !== encoded) throw new UploadSecurityError(400,"Invalid signature image.");
          const verified = await verifyUpload("signature.png","image/png",bytes,scanner);
          if ((verified.width ?? 0) > 2048 || (verified.height ?? 0) > 1024 || verified.bytes.length > 500_000) throw new UploadSecurityError(400,"Invalid signature dimensions.");
          cleanData[fl.name] = "data:image/png;base64," + verified.bytes.toString("base64");
          continue;
        } catch (error) { return uploadError(reply,error); }
      }
      // Non-layout fields are plain data, never stored as executable HTML.
      const plain = (v: string) => sanitizeHtml(v, { allowedTags: [], allowedAttributes: {} }).trim();
      const normalized = Array.isArray(result.value) ? result.value.map(plain)
        : typeof result.value === "string" ? plain(result.value) : result.value;
      if (isReq && typeof normalized === "string" && !normalized) {
        errors[fl.name] = fl.label + " is required.";
        continue;
      }
      cleanData[fl.name] = normalized;
    }

    if (Object.keys(errors).length > 0) {
      return reply.code(400).send({ error: "Please fix the highlighted form errors.", fieldErrors: errors });
    }


    const notif = form.notifications ?? {};
    const recipients = notif.admin_enabled === true ? splitRecipientList(notif.admin_emails).recipients : [];
    const smtpContact = slug === "contact-inquiry";
    const explicitVisitorReply = notif.user_enabled === true && notif.user_delivery_enabled === true;
    const candidate = typeof notif.user_email_field === "string" &&
      fieldsRes.rows.some((field) => field.type === "email" && field.visible && !field.disabled && !field.readonly && field.name === notif.user_email_field)
      ? cleanData[notif.user_email_field] : undefined;
    const visitorEmail = !Array.isArray(candidate) ? safeReplyTo(candidate) : undefined;
    // Provider configuration is read before saving, but failure to inspect it cannot block a submission.
    const queueInstalled = (recipients.length > 0 || (explicitVisitorReply && !!visitorEmail)) &&
      await emailOutboxInstalled().catch(() => false);
    const queueMail = queueInstalled && await hasActiveSiteEmail(smtpContact).catch(() => false);
    const safeMailData = emailSafeFormData(fieldsRes.rows, cleanData);
    const subjectTemplate = typeof notif.admin_subject === "string" && notif.admin_subject.trim() && notif.admin_subject !== "New form submission" ? notif.admin_subject : "New submission: " + form.name;
    const subject = interpolateTemplate(subjectTemplate, safeMailData).replace(/[\r\n]+/g, " ").slice(0,255);
    const customMessage = typeof notif.admin_message === "string" && notif.admin_message !== "A new submission was received." ? interpolateTemplate(notif.admin_message, safeMailData) : "";
    const emailConfig = recipients.length ? await emailTemplateSettings().catch(() => ({ template:DEFAULT_FORM_EMAIL_TEMPLATE, brand:{siteName:"ContentFlow",siteUrl:env.NEXT_PUBLIC_SITE_URL} })) : undefined;
    let msgBody = "";
    let msgHtml: string | undefined;
    const replyTo = typeof notif.reply_to === "string" ? safeReplyTo(interpolateTemplate(notif.reply_to, cleanData)) : undefined;

    // Save the submission and each notification record together before any network delivery.
    const client = await pool.connect();
    let submissionId: number;
    let notificationIds: number[] = [];
    try {
      await client.query("BEGIN");
      const subRes = await client.query<{ id: number }>(
        "INSERT INTO form_submissions (form_id, form_uid_snapshot, form_name_snapshot, data, status, ip_address, user_agent) " +
        "VALUES ($1, $2, $3, $4::jsonb, 'unread', $5, $6) RETURNING id",
        [form.id, form.form_uid, form.name, JSON.stringify(cleanData), req.ip, String(req.headers["user-agent"] ?? "").slice(0, 300)]
      );
      submissionId = subRes.rows[0]!.id;

      for (const grant of grants) await claimFormUpload(client,grant,submissionId);
      for (const file of attachments.data) {
        await client.query(
          "INSERT INTO form_submission_files (submission_id, field_name, file_name, mime_type, file_size, file_url) " +
          "VALUES ($1, $2, $3, $4, $5, $6)",
          [submissionId, file.field_name, file.file_name, file.mime_type, Number(file.file_size || 0), file.file_url]
        );
      }

      if (recipients.length && emailConfig) {
        const rendered = renderFormEmail({ ...emailConfig, formName:form.name, fields:fieldsRes.rows, data:cleanData, attachments:attachments.data, submissionId, submittedAt:new Date().toISOString(), customMessage });
        msgBody = rendered.text;
        msgHtml = rendered.html;
        const rows = await client.query<{ id: number; recipient: string }>(
          "INSERT INTO form_notification_logs (form_id, submission_id, recipient, subject, body, status) " +
          "SELECT $1, $2, address, $3, $4, $6 FROM unnest($5::text[]) AS address RETURNING id, recipient",
          [form.id, submissionId, subject, msgBody, recipients, queueInstalled ? queueMail ? "smtp_pending" : "smtp_off" : smtpContact ? "smtp_pending" : "logged"]
        );
        notificationIds = rows.rows.map((item) => item.id);
        if (queueMail) {
          await client.query("SAVEPOINT form_email_queue");
          try {
            for (const { id, recipient } of rows.rows) {
              await enqueueSiteEmail(client, "form_admin", { recipient, subject, text:msgBody, html:msgHtml, replyTo }, id);
            }
          } catch {
            await client.query("ROLLBACK TO SAVEPOINT form_email_queue");
            await client.query("UPDATE form_notification_logs SET status='smtp_failed' WHERE id=ANY($1::int[])", [notificationIds]);
            req.log.warn({ submissionId }, "Form saved without queuing admin notices");
          }
          await client.query("RELEASE SAVEPOINT form_email_queue");
        }
      }
      // Preserve legacy visitor log entries, but never send their arbitrary templates to a public submitter.
      if (notif.user_enabled === true && typeof notif.user_email_field === "string") {
        const userEmail = safeReplyTo(String(cleanData[notif.user_email_field] ?? ""));
        if (userEmail) {
          await client.query("SAVEPOINT form_visitor_queue");
          try {
            const send = queueMail && explicitVisitorReply && visitorEmail === userEmail &&
              await claimReplyQuota(client, form.id, userEmail, req.ip);
            const logging = explicitVisitorReply ? visitorReply : {
              subject: interpolateTemplate(String(notif.user_subject || "Thanks for your submission"), cleanData).replace(/[\r\n]+/g, " ").slice(0, 255),
              text: interpolateTemplate(String(notif.user_message || "We received your submission."), cleanData).slice(0, 32000)
            };
            const log = await client.query<{ id: number }>(
              "INSERT INTO form_notification_logs (form_id, submission_id, recipient, subject, body, status) " +
              "VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
              [form.id, submissionId, userEmail, logging.subject, logging.text,
                send ? "smtp_pending" : explicitVisitorReply ? "smtp_off" : "logged"]
            );
            if (send) await enqueueSiteEmail(client, "form_reply", { recipient:userEmail, ...visitorReply }, log.rows[0]!.id);
          } catch {
            await client.query("ROLLBACK TO SAVEPOINT form_visitor_queue");
            req.log.warn({ submissionId }, "Form saved without queuing visitor acknowledgement");
          }
          await client.query("RELEASE SAVEPOINT form_visitor_queue");
        }
      }

      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      if (error instanceof UploadSecurityError) return reply.code(error.status).send({error:error.message});
      throw error;
    } finally {
      client.release();
    }

    // A mail failure must not tell a visitor to submit again after data is already committed.
    if (!queueInstalled && smtpContact && notificationIds.length) {
      await sendLoggedFormNotifications(submissionId, notificationIds, {
        recipients, subject, text: msgBody, html:msgHtml, replyTo
      }).catch(() => req.log.warn({ submissionId }, "Form submission saved; SMTP status could not be recorded"));
    }


    return reply.code(201).send({
      ok: true,
      submissionId,
      successMessage: String(settings.success_message || "Thank you! Your submission has been received."),
      redirectUrl: safeFormRedirect(settings.redirect_url)
    });
  });
}
