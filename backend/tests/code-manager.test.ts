import assert from "node:assert/strict";
import test from "node:test";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:5432/contentflow";
process.env.JWT_ACCESS_SECRET = "test-access-secret-1234567890123456";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret-1234567890123456";
process.env.COOKIE_SECRET = "test-cookie-secret-1234567890123456";
process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.TOKEN_ENCRYPTION_KEY = "ab".repeat(32);
process.env.SESSION_SECRET = "test-only-oauth-state-secret-please-never-deploy";
process.env.REVALIDATE_SECRET = "test-only-revalidation-secret";
process.env.CORS_ORIGINS = "http://localhost:3000";

const { buildApp } = await import("../src/app.js");
const { signAccessToken } = await import("../src/utils/crypto.js");
const { validateSnippetPayload, resolveRolePermissions } = await import("../src/routes/code-manager.js");

const defaultSettings = {
  enabled: true,
  defaultStatus: "draft" as const,
  defaultScope: "public_only" as const,
  maxSnippetSize: 100000,
  allowedCodeTypes: ["html", "css", "js"] as Array<"html" | "css" | "js">,
  revisionRetention: 25,
  defaultJsStrategy: "defer" as const,
  autoInvalidateCache: true,
  duplicateIntegrationCheck: true,
  loadingDiagnostics: true,
  permissions: {
    admin: { view: true, create: true, edit: true, toggle: true, delete: true, integrations: true, restore: true, settings: true },
    editor: { view: true, create: true, edit: true, toggle: false, delete: false, integrations: false, restore: false, settings: false },
    author: { view: false, create: false, edit: false, toggle: false, delete: false, integrations: false, restore: false, settings: false }
  }
};

const emptyRules = {
  contentTypes: [],
  pageSlugs: [],
  postSlugs: [],
  categorySlugs: [],
  includePaths: [],
  excludePaths: []
};

test("validateSnippetPayload catches JS syntax errors, CSS brace mismatch, and missing selected_pages targets", () => {
  const jsErr = validateSnippetPayload(
    {
      name: "Broken JS",
      description: "",
      code_type: "js",
      code_content: "function broken( {",
      placement: "head",
      target_scope: "public_only",
      target_rules: emptyRules,
      loading_strategy: "defer",
      status: "draft"
    },
    defaultSettings,
    []
  );
  assert.equal(jsErr.validationStatus, "error");
  assert.ok(jsErr.messages.some((m) => m.text.includes("JavaScript syntax error")));

  const cssErr = validateSnippetPayload(
    {
      name: "Unclosed CSS",
      description: "",
      code_type: "css",
      code_content: "body { color: red;",
      placement: "head",
      target_scope: "public_only",
      target_rules: emptyRules,
      loading_strategy: "normal",
      status: "draft"
    },
    defaultSettings,
    []
  );
  assert.equal(cssErr.validationStatus, "error");

  const emptyScopeErr = validateSnippetPayload(
    {
      name: "No targets",
      description: "",
      code_type: "css",
      code_content: "body { margin: 0; }",
      placement: "head",
      target_scope: "selected_pages",
      target_rules: emptyRules,
      loading_strategy: "normal",
      status: "draft"
    },
    defaultSettings,
    []
  );
  assert.equal(emptyScopeErr.validationStatus, "error");

  const validCss = validateSnippetPayload(
    {
      name: "Valid CSS",
      description: "",
      code_type: "css",
      code_content: ".post-title { letter-spacing: -0.01em; }",
      placement: "head",
      target_scope: "public_only",
      target_rules: emptyRules,
      loading_strategy: "normal",
      status: "active"
    },
    defaultSettings,
    []
  );
  assert.equal(validCss.validationStatus, "valid");
});

test("resolveRolePermissions restricts toggle/delete/settings to authorized roles", () => {
  const adminPerms = resolveRolePermissions(defaultSettings, "admin");
  const editorPerms = resolveRolePermissions(defaultSettings, "editor");
  const authorPerms = resolveRolePermissions(defaultSettings, "author");

  assert.equal(adminPerms.toggle, true);
  assert.equal(editorPerms.create, true);
  assert.equal(editorPerms.toggle, false);
  assert.equal(editorPerms.delete, false);
  assert.equal(authorPerms.view, false);
});

test("Code Manager admin endpoints enforce authentication (401)", async () => {
  const app = await buildApp();
  const [overviewRes, snippetsRes, settingsRes] = await Promise.all([
    app.inject({ method: "GET", url: "/api/admin/code-manager/overview" }),
    app.inject({ method: "POST", url: "/api/admin/code-manager/snippets", payload: {} }),
    app.inject({ method: "PUT", url: "/api/admin/code-manager/settings", payload: {} })
  ]);
  assert.equal(overviewRes.statusCode, 401);
  assert.equal(snippetsRes.statusCode, 401);
  assert.equal(settingsRes.statusCode, 401);
  await app.close();
});

test("public integration output requires explicit publication and strips private settings", async () => {
  const { publicIntegration } = await import("../src/routes/code-manager.js");
  const row = { id: 2, provider: "google_analytics", enabled: true, updated_at: "fixture",
    configuration: { measurementId: "G-ABCDEF1234", privateKey: "fixture" } };
  assert.equal(publicIntegration(row), null);
  const published = { ...row, configuration: { ...row.configuration, publishOnSite: true } };
  assert.deepEqual(publicIntegration(published)?.configuration, { measurementId: "G-ABCDEF1234", targetRules: emptyRules });
  assert.equal(publicIntegration({ ...published, enabled: false }), null);
  assert.equal(publicIntegration({ ...published, configuration: { ...published.configuration, measurementId: "invalid" } }), null);
});
