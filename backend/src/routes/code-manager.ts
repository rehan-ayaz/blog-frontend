import { atomicMutation } from "../utils/atomic-mutation.js";
import { afterCommit, transactionContext } from "../db/transaction-context.js";
import vm from "node:vm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { cache } from "../cache/redis.js";
import { query } from "../db/pool.js";
import { accountRoles, authenticate } from "../plugins/auth.js";
import { invalidateNextCache } from "../utils/revalidate.js";

export type CodeManagerPermissionKey =
  | "view"
  | "create"
  | "edit"
  | "toggle"
  | "delete"
  | "integrations"
  | "restore"
  | "settings";

export interface CodeManagerRolePermissions {
  view: boolean;
  create: boolean;
  edit: boolean;
  toggle: boolean;
  delete: boolean;
  integrations: boolean;
  restore: boolean;
  settings: boolean;
}

export interface CodeManagerSettings {
  enabled: boolean;
  defaultStatus: "draft" | "active" | "disabled";
  defaultScope: "entire_site" | "public_only" | "selected_pages";
  maxSnippetSize: number;
  allowedCodeTypes: Array<"html" | "css" | "js">;
  revisionRetention: number;
  defaultJsStrategy: "normal" | "async" | "defer";
  autoInvalidateCache: boolean;
  duplicateIntegrationCheck: boolean;
  loadingDiagnostics: boolean;
  permissions: Record<string, CodeManagerRolePermissions>;
}

const DEFAULT_SETTINGS: CodeManagerSettings = {
  enabled: true,
  defaultStatus: "draft",
  defaultScope: "public_only",
  maxSnippetSize: 100000,
  allowedCodeTypes: ["html", "css", "js"],
  revisionRetention: 25,
  defaultJsStrategy: "defer",
  autoInvalidateCache: true,
  duplicateIntegrationCheck: true,
  loadingDiagnostics: true,
  permissions: {
    admin: { view: true, create: true, edit: true, toggle: true, delete: true, integrations: true, restore: true, settings: true },
    editor: { view: true, create: true, edit: true, toggle: false, delete: false, integrations: false, restore: false, settings: false },
    author: { view: false, create: false, edit: false, toggle: false, delete: false, integrations: false, restore: false, settings: false },
    contributor: { view: false, create: false, edit: false, toggle: false, delete: false, integrations: false, restore: false, settings: false },
    subscriber: { view: false, create: false, edit: false, toggle: false, delete: false, integrations: false, restore: false, settings: false }
  }
};

const TargetRulesSchema = z.object({
  contentTypes: z.array(z.string().max(500)).max(100).default([]),
  pageSlugs: z.array(z.string().max(500)).max(100).default([]),
  postSlugs: z.array(z.string().max(500)).max(100).default([]),
  categorySlugs: z.array(z.string().max(500)).max(100).default([]),
  includePaths: z.array(z.string().max(500)).max(100).default([]),
  excludePaths: z.array(z.string().max(500)).max(100).default([])
}).default({
  contentTypes: [],
  pageSlugs: [],
  postSlugs: [],
  categorySlugs: [],
  includePaths: [],
  excludePaths: []
});

const SnippetUpsertSchema = z.object({
  name: z.string().trim().min(2).max(255),
  description: z.string().max(1000).default(""),
  code_type: z.enum(["html", "css", "js"]),
  code_content: z.string().min(1).max(250000),
  placement: z.enum(["head", "body_start", "body_end"]).default("head"),
  target_scope: z.enum(["entire_site", "public_only", "selected_pages"]).default("public_only"),
  target_rules: TargetRulesSchema,
  loading_strategy: z.enum(["normal", "async", "defer"]).default("defer"),
  status: z.enum(["draft", "active", "disabled"]).default("draft")
});

const SettingsSchema = z.object({
  enabled: z.boolean(),
  defaultStatus: z.enum(["draft", "active", "disabled"]),
  defaultScope: z.enum(["entire_site", "public_only", "selected_pages"]),
  maxSnippetSize: z.number().int().min(1024).max(250000),
  allowedCodeTypes: z.array(z.enum(["html", "css", "js"])).min(1),
  revisionRetention: z.number().int().min(5).max(100),
  defaultJsStrategy: z.enum(["normal", "async", "defer"]),
  autoInvalidateCache: z.boolean(),
  duplicateIntegrationCheck: z.boolean(),
  loadingDiagnostics: z.boolean(),
  permissions: z.partialRecord(z.enum(accountRoles),
    z.object({
      view: z.boolean(),
      create: z.boolean(),
      edit: z.boolean(),
      toggle: z.boolean(),
      delete: z.boolean(),
      integrations: z.boolean(),
      restore: z.boolean(),
      settings: z.boolean()
    })
  )
});

export async function getCodeManagerSettings(): Promise<CodeManagerSettings> {
  const res = await query<{ value: Partial<CodeManagerSettings> }>(
    `SELECT value FROM settings WHERE key = 'code_manager_settings' LIMIT 1`
  );
  const raw = res.rows[0]?.value ?? {};
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    permissions: {
      ...DEFAULT_SETTINGS.permissions,
      ...Object.fromEntries(accountRoles.flatMap((role) => {
        const saved = raw.permissions?.[role];
        return saved ? [[role, saved]] : [];
      }))
    }
  };
}

export function resolveRolePermissions(settings: CodeManagerSettings, role?: string): CodeManagerRolePermissions {
  if (!role) {
    return { view: false, create: false, edit: false, toggle: false, delete: false, integrations: false, restore: false, settings: false };
  }
  return settings.permissions[role] ?? DEFAULT_SETTINGS.permissions[role] ?? {
    view: false, create: false, edit: false, toggle: false, delete: false, integrations: false, restore: false, settings: false
  };
}

function requireCmPermission(perm: CodeManagerPermissionKey) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const settings = await getCodeManagerSettings();
    const rolePerms = resolveRolePermissions(settings, req.authUser?.role);
    if (!rolePerms[perm] || (perm === "settings" && req.authUser?.role !== "admin")) {
      reply.code(403).send({ error: `Permission denied: requires '${perm}' capability in Code Manager.` });
    }
  };
}

export interface ValidationMessage {
  level: "error" | "warning";
  text: string;
}

export function validateSnippetPayload(
  input: z.infer<typeof SnippetUpsertSchema>,
  settings: CodeManagerSettings,
  existingSnippets: Array<{ id: number; name: string; placement: string; target_scope: string; code_content: string; status: string }>,
  editingId?: number
): { validationStatus: "valid" | "warning" | "error"; messages: ValidationMessage[] } {
  const messages: ValidationMessage[] = [];

  if (!settings.allowedCodeTypes.includes(input.code_type)) {
    messages.push({ level: "error", text: `Code type '${input.code_type.toUpperCase()}' is currently disabled in Code Manager Settings.` });
  }

  const byteSize = Buffer.byteLength(input.code_content, "utf8");
  if (byteSize > settings.maxSnippetSize) {
    messages.push({
      level: "error",
      text: `Code size (${byteSize} bytes) exceeds configured limit (${settings.maxSnippetSize} bytes).`
    });
  }

  if (!input.code_content.trim()) {
    messages.push({ level: "error", text: "Code content cannot be empty." });
  }

  if (input.target_scope === "selected_pages") {
    const r = input.target_rules;
    const hasTarget =
      r.contentTypes.length > 0 ||
      r.pageSlugs.length > 0 ||
      r.postSlugs.length > 0 ||
      r.categorySlugs.length > 0 ||
      r.includePaths.length > 0;
    if (!hasTarget) {
      messages.push({
        level: "error",
        text: "Selected Pages scope requires at least one content type, page, post, category, or include path."
      });
    }
  }

  // Basic syntax checks (advisory - syntax validation does not guarantee security)
  if (input.code_type === "js") {
    try {
      // Parse-only check using vm.Script; never executes code
      new vm.Script(input.code_content);
    } catch (err) {
      messages.push({
        level: "error",
        text: `JavaScript syntax error: ${err instanceof Error ? err.message : "Invalid syntax"}`
      });
    }
    if (/<\/?script\b/i.test(input.code_content)) {
      messages.push({
        level: "warning",
        text: "Do not wrap JavaScript snippet in <script> tags; the Code Manager injects the script element automatically."
      });
    }
  } else if (input.code_type === "css") {
    const opens = (input.code_content.match(/\{/g) || []).length;
    const closes = (input.code_content.match(/\}/g) || []).length;
    if (opens !== closes) {
      messages.push({ level: "error", text: `CSS brace mismatch: ${opens} '{' vs ${closes} '}'.` });
    }
    if (/<\/?style\b/i.test(input.code_content)) {
      messages.push({
        level: "warning",
        text: "Do not include <style> wrapper tags inside a CSS snippet; styles are wrapped automatically."
      });
    }
  } else if (input.code_type === "html") {
    const openScripts = (input.code_content.match(/<script\b/gi) || []).length;
    const closeScripts = (input.code_content.match(/<\/script>/gi) || []).length;
    if (openScripts !== closeScripts) {
      messages.push({ level: "error", text: "Unclosed <script> tag inside HTML snippet." });
    }
    if (input.placement === "head" && /<(div|section|footer|nav|p|h1|h2)\b/i.test(input.code_content)) {
      messages.push({
        level: "warning",
        text: "Visual HTML block elements should usually use 'body_start' or 'body_end' instead of 'head'."
      });
    }
  }

  // Duplicate detection
  const duplicateName = existingSnippets.find(
    (s) => s.id !== editingId && s.name.trim().toLowerCase() === input.name.trim().toLowerCase()
  );
  if (duplicateName) {
    messages.push({ level: "warning", text: `Another snippet named '${duplicateName.name}' already exists.` });
  }

  const normalizedBody = input.code_content.replace(/\s+/g, " ").trim();
  const duplicateCode = existingSnippets.find(
    (s) => s.id !== editingId && s.status === "active" && s.placement === input.placement && s.code_content.replace(/\s+/g, " ").trim() === normalizedBody
  );
  if (duplicateCode) {
    messages.push({
      level: "warning",
      text: `Duplicate code detected with active snippet '${duplicateCode.name}' in ${input.placement}.`
    });
  }

  const hasError = messages.some((m) => m.level === "error");
  const hasWarn = messages.some((m) => m.level === "warning");
  return {
    validationStatus: hasError ? "error" : hasWarn ? "warning" : "valid",
    messages
  };
}

async function logCmActivity(
  userId: number | undefined,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown>,
  ipAddress: string
): Promise<void> {
  await query(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
    [userId ?? null, action, entityType, entityId, JSON.stringify(details), ipAddress]
  );
}

async function invalidateCmCache(
  userId: number | undefined,
  ipAddress: string,
  auto: boolean
): Promise<{ redisVersionBumped: boolean; nextRevalidated: boolean }> {
  if (transactionContext.getStore()) {
    await afterCommit(() => invalidateCmCache(userId, ipAddress, auto));
    return { redisVersionBumped: false, nextRevalidated: false };
  }
  await cache.bumpVersion();
  let nextRevalidated = true;
  if (auto) {
    nextRevalidated = await invalidateNextCache({ scope: "settings" });
  } else {
    nextRevalidated = false;
  }
  await logCmActivity(
    userId,
    "code_cache.invalidate",
    "code_cache",
    "global",
    { redisVersionBumped: true, nextRevalidated },
    ipAddress
  );
  return { redisVersionBumped: true, nextRevalidated };
}

async function recordSnippetRevision(
  snippetId: number,
  codeContent: string,
  snapshot: Record<string, unknown>,
  changeType: string,
  userId: number | undefined,
  retention: number
): Promise<void> {
  // Serialize revision numbers for concurrent edits of the same snippet.
  await query("SELECT id FROM code_snippets WHERE id=$1 FOR UPDATE", [snippetId]);
  const [verRes, userRes] = await Promise.all([
    query<{ max_ver: number | null }>(`SELECT COALESCE(MAX(version), 0)::int AS max_ver FROM code_snippet_revisions WHERE snippet_id = $1`, [snippetId]),
    userId ? query<{ name: string }>(`SELECT name FROM users WHERE id = $1 LIMIT 1`, [userId]) : Promise.resolve({ rows: [] as Array<{ name: string }> })
  ]);
  const nextVer = (verRes.rows[0]?.max_ver ?? 0) + 1;
  const actorName = userRes.rows[0]?.name || "Admin";
  await query(
    `INSERT INTO code_snippet_revisions (snippet_id, version, code_content, configuration_snapshot, change_type, changed_by, changed_by_name)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
    [snippetId, nextVer, codeContent, JSON.stringify(snapshot), changeType, userId ?? null, actorName]
  );
  await query(
    `DELETE FROM code_snippet_revisions
     WHERE snippet_id = $1
       AND id NOT IN (
         SELECT id FROM code_snippet_revisions WHERE snippet_id = $1 ORDER BY version DESC LIMIT $2
       )`,
    [snippetId, Math.max(5, retention)]
  );
}

const integrationOptions = {
  targetScope: z.enum(["entire_site", "public_only", "selected_pages"]).optional(),
  targetRules: TargetRulesSchema.optional(),
  placement: z.enum(["head", "body_start", "body_end"]).optional(),
  loadingStrategy: z.enum(["async", "defer", "normal"]).optional()
};
const publicProviders = {
  google_analytics: z.object({ ...integrationOptions, measurementId: z.string().regex(/^G-[A-Z0-9]{6,14}$/) }),
  google_tag_manager: z.object({ ...integrationOptions, containerId: z.string().regex(/^GTM-[A-Z0-9]{4,12}$/) }),
  meta_pixel: z.object({ ...integrationOptions, pixelId: z.string().regex(/^\d{8,20}$/) }),
  google_search_console: z.object({ verificationMethod: z.literal("meta_tag"), verificationToken: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/) }),
  chat_widget: z.object({ ...integrationOptions, widgetCode: z.string().trim().min(1).max(250000) }),
  custom: z.object({ ...integrationOptions, customCode: z.string().trim().min(1).max(250000), codeType: z.enum(["html", "css", "js"]) })
};

// Only a fresh, explicit admin publication can expose an integration.
// Stored provider settings can contain private fields, so project only permitted keys.
type IntegrationRow = { id: number; provider: string; configuration: Record<string, unknown>; updated_at: string; enabled: boolean };

export function publicIntegration(row: IntegrationRow) {
  if (!row.enabled || row.configuration?.publishOnSite !== true || !Object.hasOwn(publicProviders, row.provider)) return null;
  const parsed = publicProviders[row.provider as keyof typeof publicProviders].safeParse(row.configuration);
  return parsed.success ? { id: row.id, provider: row.provider, configuration: parsed.data, updated_at: row.updated_at } : null;
}

export async function codeManagerRoutes(app: FastifyInstance): Promise<void> {
  // Public Runtime Payload: strictly active snippets & enabled integrations when Code Manager is enabled
  app.get("/api/public/code-manager/active", async (_req, reply) => {
    const version = await cache.getVersion();
    const cacheKey = `cf:v${version}:code_manager:active-v2`;
    const cached = await cache.get(cacheKey);
    if (cached) {
      reply.header("Cache-Control", "public, max-age=30, stale-while-revalidate=120");
      return reply.send(cached);
    }

    const settings = await getCodeManagerSettings();
    if (!settings.enabled) {
      const disabledPayload = { enabled: false, snippets: [], integrations: [] };
      await cache.set(cacheKey, disabledPayload, 120);
      return reply.send(disabledPayload);
    }

    const snippetsRes = await query(
      `SELECT id, name, code_type, code_content, placement, target_scope, target_rules, loading_strategy, updated_at
       FROM code_snippets
       WHERE status = 'active' AND validation_status <> 'error'
       ORDER BY id ASC`
    );

    const integrations = await query<IntegrationRow>(
      "SELECT id, provider, configuration, updated_at, enabled FROM code_integrations WHERE enabled = TRUE ORDER BY id"
    );
    const payload = {
      enabled: true,
      duplicateIntegrationCheck: settings.duplicateIntegrationCheck,
      defaultJsStrategy: settings.defaultJsStrategy,
      snippets: snippetsRes.rows,
      integrations: integrations.rows.map(publicIntegration).filter(Boolean)
    };
    await cache.set(cacheKey, payload, 120);
    reply.header("Cache-Control", "public, max-age=30, stale-while-revalidate=120");
    return reply.send(payload);
  });

  // Admin: resolved permissions & enabled state for current user
  app.get("/api/admin/code-manager/me-permissions", { preHandler: [authenticate] }, async (req, reply) => {
    const settings = await getCodeManagerSettings();
    const permissions = resolveRolePermissions(settings, req.authUser?.role);
    return reply.send({ enabled: settings.enabled, role: req.authUser?.role, permissions });
  });

  // Admin: Overview KPIs & summaries
  app.get(
    "/api/admin/code-manager/overview",
    { preHandler: [authenticate, requireCmPermission("view")] },
    async (_req, reply) => {
      const [statsRes, integrationsCountRes, recentSnippetsRes, recentIntegrationsRes, disabledRes, errorsRes, activityRes] =
        await Promise.all([
          query<{ total: string; active: string; disabled: string; draft: string; validation_errors: string }>(
            `SELECT
               COUNT(*)::text AS total,
               COUNT(*) FILTER (WHERE status = 'active')::text AS active,
               COUNT(*) FILTER (WHERE status = 'disabled')::text AS disabled,
               COUNT(*) FILTER (WHERE status = 'draft')::text AS draft,
               COUNT(*) FILTER (WHERE validation_status = 'error')::text AS validation_errors
             FROM code_snippets`
          ),
          query<{ c: string }>(
            `SELECT COUNT(*)::text AS c FROM code_integrations WHERE enabled = TRUE OR verification_status IN ('configured', 'enabled')`
          ),
          query(
            `SELECT cs.id, cs.name, cs.code_type, cs.placement, cs.target_scope, cs.status, cs.validation_status, cs.updated_at,
                    u.name AS updated_by_name
             FROM code_snippets cs
             LEFT JOIN users u ON u.id = cs.updated_by
             ORDER BY cs.updated_at DESC
             LIMIT 6`
          ),
          query(
            `SELECT id, provider, display_name, enabled, verification_status, updated_at
             FROM code_integrations
             ORDER BY updated_at DESC
             LIMIT 6`
          ),
          query(
            `SELECT id, name, code_type, placement, updated_at
             FROM code_snippets
             WHERE status = 'disabled'
             ORDER BY updated_at DESC
             LIMIT 6`
          ),
          query(
            `SELECT id, name, code_type, placement, validation_status, validation_messages, updated_at
             FROM code_snippets
             WHERE validation_status IN ('error', 'warning')
             ORDER BY updated_at DESC
             LIMIT 6`
          ),
          query(
            `SELECT a.id, a.action, a.entity_type, a.entity_id, a.details, a.created_at, u.name AS actor_name
             FROM audit_logs a
             LEFT JOIN users u ON u.id = a.user_id
             WHERE a.entity_type IN ('code_snippet', 'code_integration', 'code_manager_settings', 'code_cache')
             ORDER BY a.created_at DESC
             LIMIT 10`
          )
        ]);

      const s = statsRes.rows[0];
      return reply.send({
        stats: {
          totalSnippets: Number(s?.total ?? 0),
          activeSnippets: Number(s?.active ?? 0),
          disabledSnippets: Number(s?.disabled ?? 0),
          draftSnippets: Number(s?.draft ?? 0),
          configuredIntegrations: Number(integrationsCountRes.rows[0]?.c ?? 0),
          validationErrors: Number(s?.validation_errors ?? 0),
          recentActivityCount: activityRes.rows.length
        },
        recentSnippets: recentSnippetsRes.rows,
        recentIntegrations: recentIntegrationsRes.rows,
        disabledSnippets: disabledRes.rows,
        validationIssues: errorsRes.rows,
        recentActivity: activityRes.rows
      });
    }
  );

  // Admin: List snippets with search, filters, sort & pagination
  app.get(
    "/api/admin/code-manager/snippets",
    { preHandler: [authenticate, requireCmPermission("view")] },
    async (req, reply) => {
      const q = req.query as {
        search?: string;
        code_type?: string;
        placement?: string;
        target_scope?: string;
        status?: string;
        validation_status?: string;
        sort?: string;
        dir?: string;
        page?: string;
        limit?: string;
      };

      const page = Math.max(1, Number(q.page ?? 1) || 1);
      const limit = Math.min(50, Math.max(1, Number(q.limit ?? 15) || 15));
      const offset = (page - 1) * limit;

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (q.search?.trim()) {
        params.push(`%${q.search.trim()}%`);
        conditions.push(`(cs.name ILIKE $${params.length} OR cs.description ILIKE $${params.length})`);
      }
      if (q.code_type && q.code_type !== "all") {
        params.push(q.code_type);
        conditions.push(`cs.code_type = $${params.length}`);
      }
      if (q.placement && q.placement !== "all") {
        params.push(q.placement);
        conditions.push(`cs.placement = $${params.length}`);
      }
      if (q.target_scope && q.target_scope !== "all") {
        params.push(q.target_scope);
        conditions.push(`cs.target_scope = $${params.length}`);
      }
      if (q.status && q.status !== "all") {
        params.push(q.status);
        conditions.push(`cs.status = $${params.length}`);
      }
      if (q.validation_status && q.validation_status !== "all") {
        params.push(q.validation_status);
        conditions.push(`cs.validation_status = $${params.length}`);
      }

      const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
      const sortDir = q.dir === "asc" ? "ASC" : "DESC";
      const sortCol =
        q.sort === "name"
          ? `cs.name ${sortDir}`
          : q.sort === "status"
            ? `cs.status ${sortDir}`
            : `cs.updated_at ${sortDir}`;

      const countRes = await query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM code_snippets cs ${whereClause}`,
        params
      );
      const total = Number(countRes.rows[0]?.c ?? 0);

      params.push(limit, offset);
      const rowsRes = await query(
        `SELECT cs.*, cu.name AS created_by_name, uu.name AS updated_by_name
         FROM code_snippets cs
         LEFT JOIN users cu ON cu.id = cs.created_by
         LEFT JOIN users uu ON uu.id = cs.updated_by
         ${whereClause}
         ORDER BY ${sortCol}
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );

      return reply.send({ items: rowsRes.rows, total, page, limit });
    }
  );

  // Admin: Get single snippet
  app.get(
    "/api/admin/code-manager/snippets/:id",
    { preHandler: [authenticate, requireCmPermission("view")] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const res = await query(
        `SELECT cs.*, cu.name AS created_by_name, uu.name AS updated_by_name
         FROM code_snippets cs
         LEFT JOIN users cu ON cu.id = cs.created_by
         LEFT JOIN users uu ON uu.id = cs.updated_by
         WHERE cs.id = $1 LIMIT 1`,
        [Number(id)]
      );
      if (!res.rows[0]) return reply.code(404).send({ error: "Snippet not found" });
      return reply.send({ snippet: res.rows[0] });
    }
  );

  // Admin: Dry validation endpoint
  app.post(
    "/api/admin/code-manager/snippets/validate",
    { preHandler: [authenticate, requireCmPermission("view")] },
    async (req, reply) => {
      const parsed = SnippetUpsertSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid snippet payload", details: parsed.error.flatten() });
      }
      const [settings, existingRes] = await Promise.all([
        getCodeManagerSettings(),
        query<{ id: number; name: string; placement: string; target_scope: string; code_content: string; status: string }>(
          `SELECT id, name, placement, target_scope, code_content, status FROM code_snippets`
        )
      ]);
      const idInput = z.number().int().positive().max(2147483647).optional().safeParse((req.body as { id?: unknown })?.id);
      if (!idInput.success) return reply.code(400).send({ error: "Invalid snippet ID" });
      const editingId = idInput.data;
      const result = validateSnippetPayload(parsed.data, settings, existingRes.rows, editingId);
      return reply.send(result);
    }
  );

  // Admin: Create snippet
  app.post(
    "/api/admin/code-manager/snippets",
    {
      preHandler: [authenticate, requireCmPermission("create")],
      config: { rateLimit: { max: 30, timeWindow: "1 minute" } }
    },
    atomicMutation(async (req, reply) => {
      const parsed = SnippetUpsertSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
      }
      const d = parsed.data;
      const actorId = Number(req.authUser?.sub ?? 1);
      const settings = await getCodeManagerSettings();
      const rolePerms = resolveRolePermissions(settings, req.authUser?.role);

      if (d.status === "active" && !rolePerms.toggle) {
        return reply.code(403).send({ error: "Your role can save snippets as Draft, but requires 'toggle' permission to activate code." });
      }

      const existingRes = await query<{ id: number; name: string; placement: string; target_scope: string; code_content: string; status: string }>(
        `SELECT id, name, placement, target_scope, code_content, status FROM code_snippets`
      );
      const validation = validateSnippetPayload(d, settings, existingRes.rows);
      if (validation.validationStatus === "error") {
        return reply.code(400).send({
          error: validation.messages.find((m) => m.level === "error")?.text || "Snippet validation failed",
          validation
        });
      }

      const strategy = d.code_type === "js" ? d.loading_strategy : "normal";
      const inserted = await query(
        `INSERT INTO code_snippets (
           name, description, code_type, code_content, placement, target_scope,
           target_rules, loading_strategy, status, validation_status, validation_messages,
           created_by, updated_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11::jsonb,$12,$12)
         RETURNING *`,
        [
          d.name, d.description, d.code_type, d.code_content, d.placement, d.target_scope,
          JSON.stringify(d.target_rules), strategy, d.status, validation.validationStatus,
          JSON.stringify(validation.messages), actorId
        ]
      );
      const created = inserted.rows[0]!;
      await recordSnippetRevision(
        created.id,
        d.code_content,
        { ...d, loading_strategy: strategy },
        "created",
        actorId,
        settings.revisionRetention
      );
      await logCmActivity(
        actorId,
        "code_snippet.create",
        "code_snippet",
        String(created.id),
        { name: d.name, code_type: d.code_type, placement: d.placement, status: d.status },
        req.ip
      );
      if (d.status === "active") {
        await invalidateCmCache(actorId, req.ip, settings.autoInvalidateCache);
      } else {
        await afterCommit(() => cache.bumpVersion());
      }
      return reply.code(201).send({ snippet: created, validation });
    })
  );

  // Admin: Update snippet
  app.put(
    "/api/admin/code-manager/snippets/:id",
    {
      preHandler: [authenticate, requireCmPermission("edit")],
      config: { rateLimit: { max: 40, timeWindow: "1 minute" } }
    },
    atomicMutation(async (req, reply) => {
      const { id } = req.params as { id: string };
      const snippetId = Number(id);
      const parsed = SnippetUpsertSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Validation failed", details: parsed.error.flatten() });
      }
      const d = parsed.data;
      const actorId = Number(req.authUser?.sub ?? 1);
      const settings = await getCodeManagerSettings();
      const rolePerms = resolveRolePermissions(settings, req.authUser?.role);

      const curRes = await query<{ id: number; status: string }>(`SELECT id, status FROM code_snippets WHERE id = $1 LIMIT 1 FOR UPDATE`, [snippetId]);
      const cur = curRes.rows[0];
      if (!cur) return reply.code(404).send({ error: "Snippet not found" });

      if ((d.status === "active" || cur.status === "active") && !rolePerms.toggle) {
        return reply.code(403).send({ error: "Permission denied: your role cannot edit or activate live snippets." });
      }

      const existingRes = await query<{ id: number; name: string; placement: string; target_scope: string; code_content: string; status: string }>(
        `SELECT id, name, placement, target_scope, code_content, status FROM code_snippets`
      );
      const validation = validateSnippetPayload(d, settings, existingRes.rows, snippetId);
      if (validation.validationStatus === "error") {
        return reply.code(400).send({
          error: validation.messages.find((m) => m.level === "error")?.text || "Snippet validation failed",
          validation
        });
      }

      const strategy = d.code_type === "js" ? d.loading_strategy : "normal";
      const updated = await query(
        `UPDATE code_snippets
         SET name = $1, description = $2, code_type = $3, code_content = $4, placement = $5,
             target_scope = $6, target_rules = $7::jsonb, loading_strategy = $8, status = $9,
             validation_status = $10, validation_messages = $11::jsonb, updated_by = $12, updated_at = NOW()
         WHERE id = $13 AND ($14::boolean OR status <> 'active')
         RETURNING *`,
        [
          d.name, d.description, d.code_type, d.code_content, d.placement,
          d.target_scope, JSON.stringify(d.target_rules), strategy, d.status,
          validation.validationStatus, JSON.stringify(validation.messages), actorId, snippetId, rolePerms.toggle
        ]
      );
      if (!updated.rows[0]) return reply.code(403).send({ error: "Snippet is no longer editable with your permissions." });
      await recordSnippetRevision(
        snippetId,
        d.code_content,
        { ...d, loading_strategy: strategy },
        "edited",
        actorId,
        settings.revisionRetention
      );
      await logCmActivity(
        actorId,
        "code_snippet.edit",
        "code_snippet",
        String(snippetId),
        { name: d.name, status: d.status, placement: d.placement },
        req.ip
      );
      await invalidateCmCache(actorId, req.ip, settings.autoInvalidateCache);
      return reply.send({ snippet: updated.rows[0], validation });
    })
  );

  // Admin: Change publishing status (Draft / Active / Disabled)
  app.patch(
    "/api/admin/code-manager/snippets/:id/status",
    { preHandler: [authenticate, requireCmPermission("toggle")] },
    atomicMutation(async (req, reply) => {
      const { id } = req.params as { id: string };
      const snippetId = Number(id);
      const statusParsed = z.object({ status: z.enum(["draft", "active", "disabled"]) }).safeParse(req.body);
      if (!statusParsed.success) return reply.code(400).send({ error: "Invalid status value" });

      const nextStatus = statusParsed.data.status;
      const curRes = await query(`SELECT * FROM code_snippets WHERE id = $1 LIMIT 1 FOR UPDATE`, [snippetId]);
      const cur = curRes.rows[0];
      if (!cur) return reply.code(404).send({ error: "Snippet not found" });

      if (nextStatus === "active" && cur.validation_status === "error") {
        return reply.code(400).send({ error: "Cannot activate a snippet with validation errors. Edit and fix errors first." });
      }

      const actorId = Number(req.authUser?.sub ?? 1);
      const settings = await getCodeManagerSettings();
      const updated = await query(
        `UPDATE code_snippets SET status = $1, updated_by = $2, updated_at = NOW() WHERE id = $3 RETURNING *`,
        [nextStatus, actorId, snippetId]
      );
      await recordSnippetRevision(
        snippetId,
        cur.code_content,
        { ...cur, status: nextStatus },
        nextStatus === "active" ? "activated" : nextStatus === "disabled" ? "disabled" : "edited",
        actorId,
        settings.revisionRetention
      );
      await logCmActivity(
        actorId,
        nextStatus === "active" ? "code_snippet.activate" : nextStatus === "disabled" ? "code_snippet.disable" : "code_snippet.draft",
        "code_snippet",
        String(snippetId),
        { name: cur.name, status: nextStatus },
        req.ip
      );
      await invalidateCmCache(actorId, req.ip, settings.autoInvalidateCache);
      return reply.send({ snippet: updated.rows[0] });
    })
  );

  // Admin: Duplicate snippet (creates Draft copy)
  app.post(
    "/api/admin/code-manager/snippets/:id/duplicate",
    { preHandler: [authenticate, requireCmPermission("create")] },
    atomicMutation(async (req, reply) => {
      const { id } = req.params as { id: string };
      const srcRes = await query(`SELECT * FROM code_snippets WHERE id = $1 LIMIT 1 FOR UPDATE`, [Number(id)]);
      const src = srcRes.rows[0];
      if (!src) return reply.code(404).send({ error: "Snippet not found" });

      const actorId = Number(req.authUser?.sub ?? 1);
      const settings = await getCodeManagerSettings();
      const inserted = await query(
        `INSERT INTO code_snippets (
           name, description, code_type, code_content, placement, target_scope,
           target_rules, loading_strategy, status, validation_status, validation_messages,
           created_by, updated_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,'draft',$9,$10::jsonb,$11,$11)
         RETURNING *`,
        [
          `${src.name} (Copy)`, src.description, src.code_type, src.code_content, src.placement,
          src.target_scope, JSON.stringify(src.target_rules || {}), src.loading_strategy,
          src.validation_status, JSON.stringify(src.validation_messages || []), actorId
        ]
      );
      const copy = inserted.rows[0]!;
      await recordSnippetRevision(copy.id, copy.code_content, copy, "created", actorId, settings.revisionRetention);
      await logCmActivity(
        actorId,
        "code_snippet.duplicate",
        "code_snippet",
        String(copy.id),
        { sourceId: src.id, name: copy.name },
        req.ip
      );
      return reply.code(201).send({ snippet: copy });
    })
  );

  // Admin: Delete snippet
  app.delete(
    "/api/admin/code-manager/snippets/:id",
    { preHandler: [authenticate, requireCmPermission("delete")] },
    atomicMutation(async (req, reply) => {
      const { id } = req.params as { id: string };
      const curRes = await query<{ id: number; name: string }>(`SELECT id, name FROM code_snippets WHERE id = $1 LIMIT 1 FOR UPDATE`, [Number(id)]);
      const cur = curRes.rows[0];
      if (!cur) return reply.code(404).send({ error: "Snippet not found" });

      const actorId = Number(req.authUser?.sub ?? 1);
      const settings = await getCodeManagerSettings();
      await query(`DELETE FROM code_snippets WHERE id = $1`, [Number(id)]);
      await logCmActivity(actorId, "code_snippet.delete", "code_snippet", String(id), { name: cur.name }, req.ip);
      await invalidateCmCache(actorId, req.ip, settings.autoInvalidateCache);
      return reply.send({ ok: true });
    })
  );

  // Admin: Revisions list (all or per snippet)
  app.get(
    "/api/admin/code-manager/revisions",
    { preHandler: [authenticate, requireCmPermission("view")] },
    async (req, reply) => {
      const { snippet_id } = req.query as { snippet_id?: string };
      const where = snippet_id && Number(snippet_id) > 0 ? `WHERE r.snippet_id = $1` : "";
      const params = snippet_id && Number(snippet_id) > 0 ? [Number(snippet_id)] : [];
      const res = await query(
        `SELECT r.*, cs.name AS snippet_name, cs.code_type, cs.placement, cs.status AS current_status
         FROM code_snippet_revisions r
         INNER JOIN code_snippets cs ON cs.id = r.snippet_id
         ${where}
         ORDER BY r.created_at DESC, r.version DESC
         LIMIT 100`,
        params
      );
      return reply.send({ items: res.rows });
    }
  );

  app.get(
    "/api/admin/code-manager/snippets/:id/revisions",
    { preHandler: [authenticate, requireCmPermission("view")] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const res = await query(
        `SELECT r.*, cs.name AS snippet_name
         FROM code_snippet_revisions r
         INNER JOIN code_snippets cs ON cs.id = r.snippet_id
         WHERE r.snippet_id = $1
         ORDER BY r.version DESC`,
        [Number(id)]
      );
      return reply.send({ items: res.rows });
    }
  );

  // Admin: Restore revision (creates a NEW revision, preserving history)
  app.post(
    "/api/admin/code-manager/snippets/:id/revisions/:revId/restore",
    { preHandler: [authenticate, requireCmPermission("restore")] },
    atomicMutation(async (req, reply) => {
      const { id, revId } = req.params as { id: string; revId: string };
      const snippetId = Number(id);
      const revRes = await query(
        `SELECT * FROM code_snippet_revisions WHERE id = $1 AND snippet_id = $2 LIMIT 1`,
        [Number(revId), snippetId]
      );
      const rev = revRes.rows[0];
      if (!rev) return reply.code(404).send({ error: "Revision not found" });

      const snap = (rev.configuration_snapshot || {}) as Record<string, unknown>;
      const actorId = Number(req.authUser?.sub ?? 1);
      const settings = await getCodeManagerSettings();

      const updated = await query(
        `UPDATE code_snippets
         SET code_content = $1,
             placement = COALESCE($2, placement),
             target_scope = COALESCE($3, target_scope),
             target_rules = COALESCE($4::jsonb, target_rules),
             loading_strategy = COALESCE($5, loading_strategy),
             updated_by = $6,
             updated_at = NOW()
         WHERE id = $7 AND ($8::boolean OR status <> 'active')
         RETURNING *`,
        [
          rev.code_content,
          typeof snap.placement === "string" ? snap.placement : null,
          typeof snap.target_scope === "string" ? snap.target_scope : null,
          snap.target_rules ? JSON.stringify(snap.target_rules) : null,
          typeof snap.loading_strategy === "string" ? snap.loading_strategy : null,
          actorId,
          snippetId,
          resolveRolePermissions(settings,req.authUser?.role).toggle
        ]
      );
      if (!updated.rows[0]) return reply.code(403).send({ error: "Revision cannot be restored to an active snippet without activation permission." });

      await recordSnippetRevision(
        snippetId,
        rev.code_content,
        { ...updated.rows[0], restored_from_version: rev.version },
        "restored",
        actorId,
        settings.revisionRetention
      );
      await logCmActivity(
        actorId,
        "code_snippet.restore_revision",
        "code_snippet",
        String(snippetId),
        { name: updated.rows[0].name, restoredVersion: rev.version },
        req.ip
      );
      await invalidateCmCache(actorId, req.ip, settings.autoInvalidateCache);
      return reply.send({ snippet: updated.rows[0], restoredVersion: rev.version });
    })
  );

  // Admin: Supported target types & CMS entities for Page-Specific targeting
  app.get(
    "/api/admin/code-manager/targets",
    { preHandler: [authenticate, requireCmPermission("view")] },
    async (_req, reply) => {
      const [pagesRes, postsRes, catsRes] = await Promise.all([
        query(`SELECT id, title, slug FROM pages WHERE status = 'published' ORDER BY title ASC`),
        query(`SELECT id, title, slug FROM posts WHERE status = 'published' ORDER BY published_at DESC NULLS LAST LIMIT 200`),
        query(`SELECT id, name, slug FROM categories ORDER BY name ASC`)
      ]);
      return reply.send({
        contentTypes: [
          { value: "homepage", label: "Homepage (/)" },
          { value: "static_page", label: "Static Pages (/about, /contact, /[slug])" },
          { value: "blog_post", label: "Individual Blog Posts (/blog/[slug])" },
          { value: "blog_listing", label: "Blog Listing (/blog)" },
          { value: "blog_category", label: "Blog Categories (/category/[slug])" },
          { value: "tag_archive", label: "Tag Archives (/tag/[slug])" },
          { value: "author_profile", label: "Author Profiles (/author/[id])" },
          { value: "search", label: "Search Results (/?search=...)" }
        ],
        pages: pagesRes.rows,
        posts: postsRes.rows,
        categories: catsRes.rows
      });
    }
  );

  // Admin: Integrations list (including duplicate conflict hint against google_integrations)
  app.get(
    "/api/admin/code-manager/integrations",
    { preHandler: [authenticate, requireCmPermission("view")] },
    async (_req, reply) => {
      const [intRes, googleRes] = await Promise.all([
        query(`SELECT * FROM code_integrations ORDER BY id ASC`),
        query<{ service: string; enabled: boolean; config: Record<string, unknown> }>(
          `SELECT service, enabled, config FROM google_integrations WHERE service IN ('analytics', 'search_console')`
        ).catch(() => ({ rows: [] as Array<{ service: string; enabled: boolean; config: Record<string, unknown> }> }))
      ]);
      const gMap = new Map(googleRes.rows.map((r) => [r.service, r]));
      const items = intRes.rows.map((row: Record<string, unknown>) => {
        let duplicateWarning = "";
        if (row.provider === "google_analytics") {
          const existingGa = gMap.get("analytics");
          if (existingGa?.enabled) duplicateWarning = "Google Analytics is also enabled in Google Integrations. Duplicate loading will be automatically prevented.";
        } else if (row.provider === "google_search_console") {
          const existingGsc = gMap.get("search_console");
          if (existingGsc?.enabled) duplicateWarning = "Google Search Console is also configured in Google Integrations.";
        }
        return { ...row, duplicateWarning };
      });
      return reply.send({ items });
    }
  );

  // Admin: Update integration configuration
  app.put(
    "/api/admin/code-manager/integrations/:provider",
    { preHandler: [authenticate, requireCmPermission("integrations")] },
    atomicMutation(async (req, reply) => {
      const { provider } = req.params as { provider: string };
      const body = (req.body || {}) as {
        configuration?: Record<string, unknown>;
        enabled?: boolean;
      };
      const curRes = await query<IntegrationRow & { verification_status: string }>(`SELECT * FROM code_integrations WHERE provider = $1 LIMIT 1 FOR UPDATE`, [provider]);
      const cur = curRes.rows[0];
      if (!cur) return reply.code(404).send({ error: "Integration provider not found" });

      const cfg = body.configuration ?? (cur.configuration as Record<string, unknown>);
      const enabled = body.enabled !== undefined ? Boolean(body.enabled) : Boolean(cur.enabled);

      // A saved configuration alone must never activate dormant third-party code.
      if (body.configuration) delete cfg.publishOnSite;
      if (body.enabled === true && req.authUser?.role === "admin") cfg.publishOnSite = true;
      if (!enabled) delete cfg.publishOnSite;

      // Provider-specific validation
      let verificationStatus: "not_configured" | "configured" | "enabled" | "verification_required" = "not_configured";
      if (provider === "google_analytics") {
        const mid = String(cfg.measurementId || "").trim().toUpperCase();
        if (mid && !/^G-[A-Z0-9]{6,14}$/.test(mid)) {
          return reply.code(400).send({ error: "GA4 Measurement ID must look like G-XXXXXXXXXX." });
        }
        cfg.measurementId = mid;
        verificationStatus = mid ? (enabled ? "enabled" : "configured") : "not_configured";
      } else if (provider === "google_tag_manager") {
        const cid = String(cfg.containerId || "").trim().toUpperCase();
        if (cid && !/^GTM-[A-Z0-9]{4,12}$/.test(cid)) {
          return reply.code(400).send({ error: "GTM Container ID must look like GTM-XXXXXXX." });
        }
        cfg.containerId = cid;
        verificationStatus = cid ? (enabled ? "enabled" : "configured") : "not_configured";
      } else if (provider === "meta_pixel") {
        const pid = String(cfg.pixelId || "").trim();
        if (pid && !/^\d{8,20}$/.test(pid)) {
          return reply.code(400).send({ error: "Meta Pixel ID must be numeric (8–20 digits)." });
        }
        cfg.pixelId = pid;
        verificationStatus = pid ? (enabled ? "enabled" : "configured") : "not_configured";
      } else if (provider === "google_search_console") {
        const method = String(cfg.verificationMethod || "meta_tag");
        const token = String(cfg.verificationToken || "").trim();
        if (method === "dns_txt") {
          verificationStatus = "verification_required";
        } else if (token) {
          // Saving a verification token alone does not prove external Search Console ownership
          verificationStatus = enabled ? "verification_required" : "configured";
        } else {
          verificationStatus = "not_configured";
        }
      } else if (provider === "chat_widget") {
        const code = String(cfg.widgetCode || "").trim();
        verificationStatus = code ? (enabled ? "enabled" : "configured") : "not_configured";
      } else if (provider === "custom") {
        const code = String(cfg.customCode || "").trim();
        verificationStatus = code ? (enabled ? "enabled" : "configured") : "not_configured";
      }

      if (enabled && cfg.publishOnSite && !publicIntegration({ ...cur, configuration: cfg, enabled })) {
        return reply.code(400).send({ error: "Invalid public integration configuration." });
      }
      if (enabled && verificationStatus === "not_configured") {
        return reply.code(400).send({ error: "Configure the required integration field before enabling." });
      }

      const actorId = Number(req.authUser?.sub ?? 1);
      const settings = await getCodeManagerSettings();
      const updated = await query(
        `UPDATE code_integrations
         SET configuration = $1::jsonb, enabled = $2, verification_status = $3, updated_by = $4, updated_at = NOW()
         WHERE provider = $5
         RETURNING *`,
        [JSON.stringify(cfg), enabled, verificationStatus, actorId, provider]
      );

      await logCmActivity(
        actorId,
        "code_integration.update",
        "code_integration",
        provider,
        { enabled, verification_status: verificationStatus },
        req.ip
      );
      await invalidateCmCache(actorId, req.ip, settings.autoInvalidateCache);
      return reply.send({ integration: updated.rows[0] });
    })
  );

  // Admin: Integration toggle & technical diagnostic check
  app.patch(
    "/api/admin/code-manager/integrations/:provider/toggle",
    { preHandler: [authenticate, requireCmPermission("integrations")] },
    atomicMutation(async (req, reply) => {
      const { provider } = req.params as { provider: string };
      const enabled = Boolean((req.body as { enabled?: boolean })?.enabled);
      const curRes = await query<IntegrationRow & { verification_status: string }>(`SELECT * FROM code_integrations WHERE provider = $1 LIMIT 1 FOR UPDATE`, [provider]);
      const cur = curRes.rows[0];
      if (!cur) return reply.code(404).send({ error: "Integration not found" });

      if (enabled && cur.verification_status === "not_configured") {
        return reply.code(400).send({ error: "Configure required integration settings before enabling." });
      }
      const cfg = { ...cur.configuration, publishOnSite: enabled && req.authUser?.role === "admin" };
      if (enabled && !publicIntegration({ ...cur, configuration: cfg, enabled })) {
        return reply.code(400).send({ error: "Invalid public integration configuration." });
      }
      const nextVer = enabled
        ? provider === "google_search_console" ? "verification_required" : "enabled"
        : cur.verification_status === "enabled" ? "configured" : cur.verification_status;
      const actorId = Number(req.authUser?.sub ?? 1);
      const settings = await getCodeManagerSettings();
      const updated = await query(
        `UPDATE code_integrations SET configuration = $5::jsonb, enabled = $1, verification_status = $2, updated_by = $3, updated_at = NOW() WHERE provider = $4 RETURNING *`,
        [enabled, nextVer, actorId, provider, JSON.stringify(cfg)]
      );
      await logCmActivity(actorId, enabled ? "code_integration.enable" : "code_integration.disable", "code_integration", provider, { enabled }, req.ip);
      await invalidateCmCache(actorId, req.ip, settings.autoInvalidateCache);
      return reply.send({ integration: updated.rows[0] });
    })
  );

  // Admin: Paginated Activity Logs
  app.get(
    "/api/admin/code-manager/activity",
    { preHandler: [authenticate, requireCmPermission("view")] },
    async (req, reply) => {
      const q = req.query as { page?: string; limit?: string };
      const page = Math.max(1, Number(q.page ?? 1) || 1);
      const limit = Math.min(50, Math.max(1, Number(q.limit ?? 20) || 20));
      const offset = (page - 1) * limit;

      const [countRes, rowsRes] = await Promise.all([
        query<{ c: string }>(
          `SELECT COUNT(*)::text AS c FROM audit_logs WHERE entity_type IN ('code_snippet', 'code_integration', 'code_manager_settings', 'code_cache')`
        ),
        query(
          `SELECT a.*, u.name AS actor_name, u.role AS actor_role
           FROM audit_logs a
           LEFT JOIN users u ON u.id = a.user_id
           WHERE a.entity_type IN ('code_snippet', 'code_integration', 'code_manager_settings', 'code_cache')
           ORDER BY a.created_at DESC
           LIMIT $1 OFFSET $2`,
          [limit, offset]
        )
      ]);
      return reply.send({ items: rowsRes.rows, total: Number(countRes.rows[0]?.c ?? 0), page, limit });
    }
  );

  // Admin: Settings Get & Update
  app.get(
    "/api/admin/code-manager/settings",
    { preHandler: [authenticate, requireCmPermission("view")] },
    async (_req, reply) => {
      const settings = await getCodeManagerSettings();
      return reply.send({ settings });
    }
  );

  app.put(
    "/api/admin/code-manager/settings",
    { preHandler: [authenticate, requireCmPermission("settings")] },
    atomicMutation(async (req, reply) => {
      const parsed = SettingsSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid Code Manager settings", details: parsed.error.flatten() });
      }
      const actorId = Number(req.authUser?.sub ?? 1);
      await query(
        `INSERT INTO settings (key, value, is_encrypted, updated_at)
         VALUES ('code_manager_settings', $1::jsonb, FALSE, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [JSON.stringify(parsed.data)]
      );
      await logCmActivity(actorId, "code_manager_settings.update", "code_manager_settings", "settings", { enabled: parsed.data.enabled }, req.ip);
      await invalidateCmCache(actorId, req.ip, parsed.data.autoInvalidateCache);
      return reply.send({ settings: parsed.data });
    })
  );

  // Admin: Manual Cache Invalidation action
  app.post(
    "/api/admin/code-manager/cache/invalidate",
    { preHandler: [authenticate, requireCmPermission("edit")] },
    async (req, reply) => {
      const actorId = Number(req.authUser?.sub ?? 1);
      const res = await invalidateCmCache(actorId, req.ip, true);
      return reply.send({ ok: true, ...res });
    }
  );
}
