import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import postcss from "postcss";

const mediaPath = "app/admin/(dashboard)/media/";
const css = postcss.parse(readFileSync(mediaPath + "media-library.module.css", "utf8"));
function ruleValue(selector: string, property: string, container?: string) {
  let value: string | undefined;
  css.walkRules(rule => {
    if (!rule.selectors.includes(selector)) return;
    if (container ? rule.parent?.type !== "atrule" || rule.parent.params !== container : rule.parent?.type !== "root") return;
    rule.walkDecls(property, decl => { value = decl.value; });
  });
  return value;
}

test("media toolbar has explicit top spacing and wraps within the admin workspace", () => {
  const page = readFileSync(mediaPath + "page.tsx", "utf8");
  assert.match(page, /className=\{"cf-workspace " \+ styles\.workspace\}/);
  const toolbar = ".workspace .toolbar:global(.cf-panel-toolbar)";
  assert.equal(ruleValue(toolbar, "padding"), "12px var(--cf-panel-pad) 16px");
  assert.equal(ruleValue(toolbar, "flex-wrap"), "wrap");
  assert.equal(ruleValue(toolbar, "flex-direction", "(max-width: 460px)"), "column");
});

test("media form and filters use bounded columns instead of overflowing or creating empty tracks", () => {
  const form = ".workspace :global(.cf-media-form)";
  const filters = '.workspace :global(.cf-list-filters[data-filters="one"])';
  assert.equal(ruleValue(form, "grid-template-columns"), "minmax(0, 1fr) minmax(0, 1.4fr) minmax(0, 1.2fr) auto");
  assert.equal(ruleValue(form, "grid-template-columns", "(max-width: 900px)"), "repeat(2, minmax(0, 1fr))");
  assert.equal(ruleValue(form, "grid-template-columns", "(max-width: 660px)"), "minmax(0, 1fr)");
  assert.equal(ruleValue(filters, "grid-template-columns", "(max-width: 660px)"), "minmax(0, 1fr)");
});
