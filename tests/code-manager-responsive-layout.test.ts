import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import postcss from "postcss";

const page = readFileSync("components/admin/code-manager/CodeManagerWorkspace.tsx", "utf8");
const css = postcss.parse(readFileSync("app/admin/(dashboard)/admin.css", "utf8"));
function ruleValue(selector: string, prop: string, condition?: string) {
  let value: string | undefined;
  css.walkRules(rule => {
    if (!rule.selectors.includes(selector)) return;
    if (condition ? rule.parent?.type !== "atrule" || rule.parent.params !== condition : rule.parent?.type !== "root") return;
    rule.walkDecls(prop, decl => { value = decl.value; });
  });
  return value;
}

test("Code Manager actions have dedicated equal-width buttons rather than SEO icon-only sizing", () => {
  assert.match(page, /className="cf-actions cf-code-actions"/);
  assert.doesNotMatch(page, /className="cf-actions cf-post-buttons"/);
  const table = ".cf-posts-table.cf-custom-code-table";
  const button = ".cf-custom-code-table .cf-code-actions .cf-button";
  assert.equal(ruleValue(table, "--cf-post-action-width"), "300px");
  assert.equal(ruleValue(button, "inline-size"), "84px");
  assert.equal(ruleValue(button, "min-block-size"), "36px");
  assert.equal(ruleValue(button, "inline-size", "(660px < width < 960px)"), "34px");
  assert.equal(ruleValue('.cf-custom-code-table td[data-layout="actions"]', "width", "(max-width: 660px)"), "auto");
  assert.equal(ruleValue(".cf-custom-code-table .cf-code-action-label", "clip-path", "(660px < width < 960px)"), "inset(50%)");
});

test("Code Manager pagination uses equal button tracks and consistent responsive gaps", () => {
  assert.match(page, /<nav className="cf-pagination cf-code-pagination" aria-label="Code library pagination">/);
  assert.equal(ruleValue(".cf-code-pagination", "display"), "grid");
  assert.equal(ruleValue(".cf-code-pagination", "gap"), "10px");
  assert.equal(ruleValue(".cf-code-pagination", "grid-template-columns"), "minmax(100px, 1fr) auto minmax(100px, 1fr)");
  assert.equal(ruleValue(".cf-code-pagination", "gap", "(max-width: 460px)"), "8px");
});

