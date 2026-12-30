import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import postcss from "postcss";

const dashboard = "app/admin/(dashboard)";
const css = postcss.parse(readFileSync(dashboard + "/admin.css", "utf8"));
const editorPage = readFileSync(dashboard + "/post-editor/page.tsx", "utf8");
const richEditor = readFileSync("components/admin/AdminRichEditor.tsx", "utf8");

function cssValue(selector: string, property: string, condition?: string): string {
  const matches: string[] = [];
  css.walkRules((rule) => {
    if (!rule.selectors.includes(selector)) return;
    if (condition !== undefined) {
      if (rule.parent?.type !== "atrule" || rule.parent.params !== condition) return;
    } else if (rule.parent?.type !== "root") {
      return;
    }
    rule.walkDecls(property, (declaration) => { matches.push(declaration.value); });
  });
  const value = matches.at(-1);
  assert.ok(value !== undefined, "Missing " + property + " on " + selector);
  return value;
}

test("post editor gives narrow workspaces a single bounded column and wraps compact actions", () => {
  assert.match(editorPage, /className="cf-workspace cf-post-editor"/);
  assert.match(editorPage, /className="cf-editor-fields"/);
  assert.equal(cssValue(".cf-post-editor .cf-editor-fields", "inline-size"), "100%");
  assert.equal(cssValue(".cf-post-editor .cf-detail-grid", "grid-template-columns"), "minmax(0, 1fr) minmax(285px, .52fr)");
  assert.equal(cssValue(".cf-post-editor .cf-detail-grid", "grid-template-columns", "(max-width: 850px)"), "minmax(0, 1fr)");
  assert.equal(cssValue(".cf-post-editor .cf-page-actions > .cf-button", "flex", "(max-width: 480px)"), "1 1 auto");
});

test("editor uses a scrollable writing area, bounded preview and accessible full-screen controls", () => {
  assert.match(richEditor, /className="cf-re-editing"/);
  assert.match(richEditor, /className="cf-re-group cf-re-mode-actions"/);
  assert.match(richEditor, /className="cf-re-preview-frame"/);
  assert.equal(cssValue(".cf-re-preview-frame", "max-inline-size"), "100%");
  assert.equal(cssValue(".cf-re-canvas", "overflow-x"), "auto");
  assert.equal(cssValue(".cf-re-fullscreen", "grid-template-rows"), "auto auto minmax(0, 1fr) auto");
  assert.equal(cssValue(".cf-re-fullscreen > .cf-re-editing", "grid-row"), "3");
  assert.equal(cssValue(".cf-re-fullscreen > .cf-re-editing", "overflow"), "auto");
  assert.equal(cssValue(".cf-re-fullscreen > .cf-re-footer", "grid-row"), "4");
  assert.equal(cssValue(".cf-re-btn", "min-block-size", "(max-width: 560px)"), "36px");
});

test("shared code editor has no empty status gap, padding strip or inner rounded corners", () => {
  const monaco = readFileSync("components/admin/AdminMonacoEditor.tsx", "utf8");
  assert.match(monaco, /padding: \{ top: 0, bottom: 0 \}/);
  assert.match(monaco, /cf-monaco-status" aria-live="polite"/);
  assert.equal(cssValue(".cf-monaco-status:empty", "position"), "absolute");
  assert.equal(cssValue(".cf-monaco-resizable", "padding"), "0");
  assert.equal(cssValue(".cf-monaco-resizable", "border-radius"), "0");
  assert.equal(cssValue(".cf-monaco-resizable", "resize"), "vertical");
  assert.equal(cssValue(".cf-admin .cf-monaco-resizable textarea.cf-input-code", "border-radius"), "0");
});

test("shared admin layout contains long titles, toolbars and cards on narrow screens", () => {
  assert.equal(cssValue(".cf-admin .cf-workspace", "grid-template-columns"), "minmax(0, 1fr)");
  assert.equal(cssValue(".cf-admin .cf-panel-stack", "grid-template-columns"), "minmax(0, 1fr)");
  assert.match(cssValue(".cf-admin .cf-kpi-grid", "grid-template-columns"), /min\(100%, 195px\)/);
  assert.equal(cssValue(".cf-page-actions", "max-inline-size"), "100%");
  assert.equal(cssValue(".cf-page-heading :is(h1, p)", "overflow-wrap"), "anywhere");
});

test("admin navigation omits retired Automation and AI tabs without removing other tools", () => {
  const shell = readFileSync("components/admin/AdminShell.tsx", "utf8");
  assert.doesNotMatch(shell, /href: "\/admin\/automation"/);
  assert.doesNotMatch(shell, /ai-studio|AdminAiChat|AdminRobotDemo/);
  assert.match(shell, /href: "\/admin\/database-optimizer"/);
  assert.match(shell, /href: "\/admin\/posts\/wordpress-import"/);
});


test("retired AI support UI, provider field and background route are removed", () => {
  const fallback = readFileSync(dashboard + "/[section]/page.tsx", "utf8");
  const settings = readFileSync(dashboard + "/setting/page.tsx", "utf8");
  const app = readFileSync("backend/src/app.ts", "utf8");
  const admin = readFileSync("backend/src/routes/admin.ts", "utf8");
  assert.match(fallback, /section\.startsWith\("ai-"\)\) redirect\("\/admin"\)/);
  assert.doesNotMatch(settings, /AI Provider API Key|aiApiKey|cf-provider-key/);
  assert.doesNotMatch(app, /aiSupportRoutes|routes\/ai-support/);
  assert.doesNotMatch(admin, /d\.ai_api_key|ai_api_key: z\./);
  assert.doesNotMatch(settings, /Custom CSS/);
  assert.doesNotMatch(settings, /Site Verification Tags/);
});

test("page editor shares the post editor bounded grid, SEO panels and mobile layout", () => {
  const page = readFileSync(dashboard + "/pages/page.tsx", "utf8");
  assert.match(page, /className="cf-workspace cf-page-editor"/);
  assert.match(page, /title="SEO & Social Meta"/);
  assert.match(page, /title="SEO Analyzer"/);
  assert.match(page, /<PageRevisionPanel/);
  for (const [suffix, prop, condition] of [
    [".cf-editor-fields", "inline-size", undefined],
    [".cf-detail-grid", "grid-template-columns", undefined],
    [".cf-detail-grid", "grid-template-columns", "(max-width: 850px)"],
    [".cf-page-actions > .cf-button", "flex", "(max-width: 480px)"],
  ] as const) {
    assert.equal(cssValue(".cf-page-editor " + suffix, prop, condition), cssValue(".cf-post-editor " + suffix, prop, condition));
  }
});


test("forms list has one action row, equal data-column spacing and narrow-screen overflow", () => {
  const forms = readFileSync(dashboard + "/forms/page.tsx","utf8");
  assert.match(forms,/className="cf-panel cf-forms-list-panel"/);
  const table = ".cf-forms-list-panel .cf-admin-list";
  const actions = table + ' td[data-layout="actions"] .cf-row-actions';
  assert.equal(cssValue(actions,"flex-wrap"),"nowrap");
  assert.equal(cssValue(actions,"gap"),"6px");
  assert.equal(cssValue(actions + " > :is(button, a)","flex"),"0 0 auto");
  assert.equal(cssValue(table,"table-layout","(width > 660px)"),"fixed");
  assert.equal(cssValue(table,"min-width","(width > 660px)"),"1040px");
  assert.equal(cssValue(table + ' :is(th, td)[data-layout="actions"]',"width","(width > 660px)"),"430px");
  assert.equal(cssValue(table + " :is(th, td):not(:first-child, :last-child)","padding-inline","(width > 660px)"),"12px");
  assert.equal(cssValue(actions,"overflow-x","(max-width: 660px)"),"auto");
});

test("all SEO summaries reserve an independent arrow cell and wrap metadata with the label",()=>{
 const report=readFileSync("components/admin/AdminSeoReport.tsx","utf8");
 const listing=readFileSync("components/admin/ContentSeoFields.tsx","utf8");
 assert.match(report,/className="cf-seo-summary-main"/);
 assert.match(listing,/<SeoDisclosureSummary label=\{title\}/);
 assert.equal(cssValue(".cf-admin details.cf-seo-disclosure > summary.cf-seo-summary","grid-template-columns"),"minmax(0, 1fr) 28px");
 assert.equal(cssValue(".cf-admin details.cf-seo-disclosure > summary.cf-seo-summary::after","grid-column"),"2");
 assert.equal(cssValue(".cf-seo-summary-main","flex-wrap"),"wrap");
 assert.equal(cssValue(".cf-seo-summary-meta","max-width"),"100%");
});

test("main dashboard omits traffic and SEO cards while preserving its existing panels", () => {
  const page = readFileSync(dashboard + "/page.tsx", "utf8");
  assert.doesNotMatch(page, /Website Traffic|SEO Overview|cf-traffic-title|cf-seo-summary-title/);
  for (const title of ["Recent Posts", "Publishing Status", "Quick Actions", "Most Viewed Posts", "Recent Activity"]) {
    assert.ok(page.includes(title), "Missing retained dashboard panel: " + title);
  }
});

test("retired admin workspaces are removed and only supported dynamic sections render", () => {
  const fallback = readFileSync(dashboard + "/[section]/page.tsx", "utf8");
  const retired = ["automation", "daily-automation", "workflows", "automation-logs", "publishing-calendar", "publishing-queue", "publishing", "website", "email-campaigns"];
  for (const route of retired) {
    assert.ok(!fallback.includes('"' + route + '":') && !fallback.includes("\n  " + route + ":"), "Retired workspace remains: " + route);
  }
  assert.doesNotMatch(fallback, /const workspaces|No Content Available|Workspace availability/);
  assert.match(fallback, /if \(section === "users" \|\| section === "roles" \|\| section === "authors"\) return <PeopleSection/);
  assert.match(fallback, /if \(section === "profile"\) return <ProfileSection/);
  assert.match(fallback, /redirect\("\/admin"\);\s*\}\s*$/);
  assert.ok(readFileSync(dashboard + "/posts/page.tsx", "utf8").includes("/api/admin/posts"));
  assert.ok(readFileSync(dashboard + "/newsletter/page.tsx", "utf8").includes("/api/admin/newsletter/campaigns"));
});

test("unknown admin paths redirect to the dashboard and admin not-found uses admin styles", () => {
  const catchall = readFileSync(dashboard + "/[...missing]/page.tsx", "utf8");
  const boundary = readFileSync(dashboard + "/not-found.tsx", "utf8");
  assert.match(catchall, /redirect\("\/admin"\)/);
  assert.match(boundary, /cf-workspace/);
  assert.match(boundary, /href="\/admin"/);
});
