import type { FastifyInstance, FastifyRequest, preHandlerHookHandler } from "fastify";
import { z } from "zod";
import { query } from "../db/pool.js";
import { collectSecurityDevice } from "../utils/security-device.js";
import { publicSecurityContext, type PublicSecurityContext } from "../utils/security-context.js";

// Keep the wire format unchanged: Fastify exposes URL parameters as strings.
// Never allow NaN, fractional, negative, exponential, or out-of-range IDs into SQL.
const positiveId = z.string().regex(/^\d{1,10}$/).refine(value => Number(value) >= 1 && Number(value) <= 2147483647);
const slug = z.string().min(1).max(255).regex(/^[^/\\\u0000-\u001f\u007f]+$/);
const page = z.string().regex(/^\d{1,7}$/).refine(value => Number(value) >= 1 && Number(value) <= 1_000_000).optional();
const limit = z.string().regex(/^\d{1,4}$/).refine(value => Number(value) >= 1 && Number(value) <= 1000).optional();
const search = z.string().max(500).optional();
const dir = z.enum(["asc", "desc"]).optional();
const idFilter = z.union([positiveId, z.literal("all"), z.literal("")]).optional();
const list = { page, limit, search };
const date = z.union([z.iso.date(), z.literal("")]).optional();
const querySchemas: Record<string, z.ZodType> = {
  "/api/posts": z.strictObject({ ...list, category: z.string().max(255).optional(), tag: z.string().max(255).optional(),
    author: idFilter, ids: z.string().max(550).refine(value => value.split(",").length <= 50 && value.split(",").every(id => positiveId.safeParse(id).success)).optional() }),
  "/api/admin/posts": z.strictObject({ ...list, status: z.enum(["all","published","draft","pending","scheduled","archived","trash"]).optional(), category_id: idFilter,
    date: z.union([z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/), z.literal("")]).optional(), sort: z.enum(["date","title","author","id"]).optional(), dir }),
  "/api/admin/forms": z.strictObject({ ...list, status: z.enum(["all","published","draft"]).optional(), sort: z.enum(["name","created","updated"]).optional(), dir }),
  "/api/admin/forms/submissions": z.strictObject({ ...list, form_id: idFilter, status: z.enum(["all","read","unread"]).optional(), date_from: date, date_to: date }),
  "/api/admin/forms/submissions/export": z.strictObject({ form_id: idFilter, format: z.enum(["csv","xls"]).optional() }),
  "/api/admin/comments": z.strictObject({ status: z.enum(["all","approved","pending","spam","trash"]).optional() }),
  "/api/admin/analytics": z.strictObject({ range: z.enum(["daily","weekly","monthly"]).optional() }),
  "/api/admin/code-manager/snippets": z.strictObject({ ...list, code_type: z.enum(["all","html","css","js"]).optional(),
    placement: z.enum(["all","head","body_start","body_end"]).optional(), target_scope: z.enum(["all","entire_site","public_only","selected_pages"]).optional(),
    status: z.enum(["all","draft","active","disabled"]).optional(), validation_status: z.enum(["all","valid","warning","error","pending"]).optional(),
    sort: z.enum(["name","status","updated"]).optional(), dir }),
  "/api/admin/code-manager/revisions": z.strictObject({ snippet_id: idFilter }),
  "/api/admin/code-manager/activity": z.strictObject({ page, limit }),
  "/api/public/redirect": z.strictObject({ path:z.string().max(500).optional() }),
  "/api/media/files/:id": z.strictObject({ download: z.enum(["0","1"]).optional(), local: z.enum(["0","1"]).optional(), preview: z.string().regex(/^\d{1,16}$/).optional() }),
};
const rectified404 = z.strictObject({ path: z.string().min(1).max(8_192), referrer: z.string().max(8_192).optional() });
const requestBodySchemas: Record<string, z.ZodType> = {
  "PATCH /api/admin/subscribers/:id": z.strictObject({ status: z.enum(["active","unsubscribed"]), consent: z.boolean().optional() }),
  "POST /api/admin/comments/:id/reply": z.strictObject({ content: z.string().trim().min(2).max(3000) }),
  "PUT /api/admin/code-manager/integrations/:provider": z.strictObject({
    // Config keys vary by provider; values are bounded scalar strings, never nested objects/arrays.
    configuration: z.record(z.string().min(1).max(80), z.union([z.string().max(250000),z.boolean(),z.number().finite(),z.null()])).optional(), enabled: z.boolean().optional()
  }),
  "PATCH /api/admin/code-manager/integrations/:provider/toggle": z.strictObject({ enabled: z.boolean() }),
  "POST /api/public/404-log": rectified404,
};

// Explicit list of routes previously converting IDs manually. Existing UUID, OAuth, file,
// listing id=0 and webhook routes retain their specialized validation.
const numericRoutes = /^\/api\/(?:admin\/(?:categories|tags|comments|subscribers|newsletter\/campaigns|contact-messages|pages|menus|posts|redirects|404-logs|forms|users|audit-records|code-manager\/snippets)|authors)\/(?:[^/]*\/)*:(?:id|subId|revId)(?:\/|$)/;
function paramsSchema(url: string): z.ZodType | undefined {
  if (numericRoutes.test(url)) {
    const shape: Record<string, z.ZodType> = {};
    for (const name of url.matchAll(/:([A-Za-z][A-Za-z0-9_]*)/g)) {
      if (name[1] === "id" || name[1] === "subId" || name[1] === "revId") shape[name[1]] = positiveId;
      else return;
    }
    return z.strictObject(shape);
  }
  if (url === "/api/forms/:slug/upload/:uploadId") return z.strictObject({ slug, uploadId: z.uuid() });
  if (/^\/api\/(?:posts|pages|forms)\/:slug(?:\/|$)/.test(url)) return z.strictObject({ slug });
  if (url === "/api/admin/forms/files/:filename") return z.strictObject({ filename: z.string().regex(/^[0-9a-f-]{36}\.[a-z0-9]{1,6}$/) });
  if (url === "/api/admin/media/:id") return z.strictObject({id:positiveId});
  if (/^\/api\/admin\/code-manager\/integrations\/:provider(?:\/|$)/.test(url)) {
    return z.strictObject({ provider: z.enum(["google_analytics","google_tag_manager","meta_pixel","google_search_console","chat_widget","custom"]) });
  }
}

export function routeValidation(method: string, url: string): preHandlerHookHandler | undefined {
  const params = paramsSchema(url);
  const querystring = method === "GET" || method === "HEAD" ? querySchemas[url] : undefined;
  const body = requestBodySchemas[method + " " + url];
  if (!params && !querystring && !body) return;
  return async (req, reply) => {
    if (reply.sent) return;
    if (params && !params.safeParse(req.params).success) { await reply.code(400).send({ error: "Invalid route parameters." }); return; }
    if (querystring && !querystring.safeParse(req.query ?? {}).success) { await reply.code(400).send({ error: "Invalid query parameters." }); return; }
    if (body && !body.safeParse(req.body ?? {}).success) { await reply.code(400).send({ error: "Invalid request payload." }); return; }
  };
}

type AuditDescriptor = { action: string; entity: string; responseKey?: string; onlyCreated?: boolean; callbackQuery?: "oauth" };
const auditRoutes: Record<string, AuditDescriptor> = {};
function event(method: string, path: string, action: string, entity: string, responseKey?: string, onlyCreated?: boolean) {
  auditRoutes[method + " " + path] = { action, entity, responseKey, onlyCreated };
}
function crud(path: string, entity: string, responseKey=entity, methods=["create","update","delete"]) {
  if(methods.includes("create")) event("POST", path, entity+".create", entity, responseKey);
  if(methods.includes("update")) event("PUT", path+"/:id", entity+".update", entity);
  if(methods.includes("delete")) event("DELETE", path+"/:id", entity+".delete", entity);
}
const admin="/api/admin";
crud(admin+"/categories","category");
crud(admin+"/tags","tag");
crud(admin+"/pages","page");
crud(admin+"/forms","form");
crud(admin+"/menus","menu","menu",["delete"]); // create/update already write transactionally.
crud(admin+"/posts","post","post",["delete"]); // create/update separately logged.
crud(admin+"/subscribers","subscriber","subscriber",["create","delete"]);
crud(admin+"/newsletter/campaigns","newsletter_campaign","campaign",["create","delete"]);
crud(admin+"/redirects","redirect");
event("PATCH",admin+"/subscribers/:id","subscriber.update","subscriber");
event("POST",admin+"/newsletter/campaigns/:id/send","newsletter_campaign.queue","newsletter_campaign");
event("POST",admin+"/newsletter/campaigns/:id/process","newsletter_campaign.process","newsletter_campaign");
event("POST",admin+"/settings/smtp/verify","email.configuration_verify","email");
event("POST",admin+"/settings/smtp/providers/:provider/verify","email.provider_verify","email");
event("POST",admin+"/seo/social-image-check","seo.social_image_check","seo");
event("POST",admin+"/newsletter/campaigns/:id/test","newsletter_campaign.test","newsletter_campaign");
event("DELETE",admin+"/contact-messages/:id","contact_message.delete","contact_message");
event("PUT",admin+"/settings","settings.update","settings");
event("PUT",admin+"/settings/cloudinary","cloudinary.settings_update","settings");
event("POST",admin+"/settings/cloudinary/migration/start","cloudinary.migration_start","media");
event("POST",admin+"/settings/cloudinary/migration/:id/retry","cloudinary.migration_retry","media");
event("POST",admin+"/pages/:id/revisions/:revId/restore","page.restore_revision","page");
event("POST",admin+"/posts/:id/revisions/:revId/restore","post.restore_revision","post");
event("POST",admin+"/posts/:id/duplicate","post.duplicate","post","post");
event("POST",admin+"/menus/:id/duplicate","menu.duplicate","menu","menu");
event("PUT",admin+"/menus/locations","menu.locations_update","menu");
event("POST",admin+"/forms/:id/duplicate","form.duplicate","form","form");
event("PATCH",admin+"/forms/:id/status","form.status_update","form");
event("PUT",admin+"/forms/email-template","form_email_template.update","form_email_template");
event("PATCH",admin+"/forms/submissions/:subId/status","form_submission.status_update","form_submission");
event("DELETE",admin+"/forms/submissions/:subId","form_submission.delete","form_submission");
event("POST",admin+"/forms/submissions/bulk-delete","form_submission.bulk_delete","form_submission");
event("PATCH",admin+"/comments/:id","comment.moderate","comment");
event("POST",admin+"/comments/bulk","comment.bulk_moderate","comment");
event("POST",admin+"/comments/:id/restore","comment.restore","comment");
event("POST",admin+"/comments/:id/reply","comment.reply","comment","reply");
event("DELETE",admin+"/comments/:id","comment.trash","comment");
event("PUT",admin+"/comments/settings","comment.settings_update","settings");
event("PUT",admin+"/seo/listing/:kind/:id","seo.listing_update","seo");
event("PUT",admin+"/seo/schema","seo.schema_update","seo");
event("PUT",admin+"/seo/robots","seo.robots_update","seo");
event("DELETE",admin+"/404-logs/:id","not_found_log.delete","not_found_log");
event("POST",admin+"/media","media.create","media","media");
event("POST",admin+"/media/upload","media.upload","media","media");
event("POST",admin+"/media/upload/complete","media.upload_complete","media","media");
event("PATCH",admin+"/media/db-upload/:id","media.upload_complete","media","media",true);
event("PATCH",admin+"/media/:id","media.update","media");
event("DELETE",admin+"/media/:id","media.delete","media");
event("POST",admin+"/media/bulk-delete","media.bulk_delete","media");
event("PUT",admin+"/settings/smtp","email.configuration_update","email");
event("PUT",admin+"/settings/smtp/providers/:provider","email.provider_update","email");
event("POST",admin+"/settings/smtp/providers/:provider/activate","email.provider_activate","email");
event("POST",admin+"/settings/smtp/providers/:provider/deactivate","email.provider_deactivate","email");
event("POST",admin+"/settings/smtp/providers/:provider/test","email.provider_test","email");
event("POST",admin+"/settings/smtp/oauth/:provider/start","email.oauth_start","email");
event("POST",admin+"/settings/smtp/oauth/:provider/disconnect","email.oauth_disconnect","email");
auditRoutes["GET "+admin+"/settings/smtp/oauth/:provider/callback"]={action:"email.oauth_connected",entity:"email",callbackQuery:"oauth"};
// Exporting privacy-sensitive records is a significant administrative access event.
event("GET",admin+"/subscribers/export","subscriber.export","subscriber");
event("GET",admin+"/forms/submissions/export","form_submission.export","form_submission");

type AuditEvent = { actorId: number; action: string; entity: string; entityId: string; ipAddress: string };
type AuditWriter = (event: AuditEvent, context: PublicSecurityContext) => Promise<unknown>;
const defaultAuditWriter: AuditWriter = (e,context) => query(
  "INSERT INTO audit_logs(user_id,action,entity_type,entity_id,ip_address,details,security_context) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb)",
  [e.actorId,e.action,e.entity,e.entityId,e.ipAddress,JSON.stringify({ recorded_by: "admin_security_coverage" }),JSON.stringify(context)]
);
const numericId = (value: unknown) => {
  if (typeof value !== "number" && typeof value !== "string") return undefined;
  return positiveId.safeParse(String(value)).success ? String(Number(value)) : undefined;
};
function entityId(req: FastifyRequest, desc: AuditDescriptor, payload: unknown): string {
  if (desc.responseKey && typeof payload === "string" && payload.length <= 2_000_000) {
    try {
      const parsed = JSON.parse(payload);
      const id = numericId(parsed?.[desc.responseKey]?.id);
      if (id) return id;
    } catch { /* non-JSON or intentionally redacted */ }
  }
  const params=req.params as Record<string, unknown> | undefined;
  return numericId(params?.id) ?? numericId(params?.subId) ?? "global";
}

// Register before route plugins. Append validation after existing route authorization
// hooks, so unauthenticated requests still receive the normal authentication error.
export function registerSecurityCoverage(app: FastifyInstance, auditWriter: AuditWriter = defaultAuditWriter): void {
  app.addHook("onRoute", options => {
    const methods = Array.isArray(options.method) ? options.method : [options.method];
    const validations = new Map<string, preHandlerHookHandler>(methods.flatMap(method => {
      const validate = routeValidation(method, options.url);
      return validate ? [[method, validate] as const] : [];
    }));
    if (!validations.size) return;
    const original = Array.isArray(options.preHandler) ? options.preHandler : options.preHandler ? [options.preHandler] : [];
    const validate: preHandlerHookHandler = async function(req,reply) {
      const handler=validations.get(req.method);
      if (handler) await handler.call(this,req,reply,()=>{});
    };
    options.preHandler = [...original, validate];
  });
  // Record only successful authenticated actions on the explicit missing-event list.
  // Never include raw request data, cookies, keys, querystrings or response bodies.
  app.addHook("onSend", async (req,reply,payload) => {
    const desc=auditRoutes[req.method+" "+req.routeOptions.url];
    const actorId=numericId(req.authUser?.sub);
    if (!desc || !actorId) return payload;
    const location=reply.getHeader("location");
    const callbackSuccess=desc.callbackQuery && reply.statusCode===303 && typeof location==="string" && location.endsWith("?"+desc.callbackQuery+"=connected");
    if (desc.callbackQuery ? !callbackSuccess : (reply.statusCode < 200 || reply.statusCode >= 300 ||
        (desc.onlyCreated && reply.statusCode !== 201))) return payload;
    try {
      const device=collectSecurityDevice(req);
      await auditWriter({ actorId:Number(actorId), action:desc.action, entity:desc.entity,
        entityId:entityId(req,desc,payload), ipAddress:device.ipAddress||"" },publicSecurityContext({...device.context,status:"success"}));
    } catch {
      // The mutation may already be committed. Do not misreport its outcome;
      // emit an operational warning without disclosing private request data.
      req.log.error({ action: desc.action }, "Admin audit record could not be persisted.");
    }
    return payload;
  });
}
