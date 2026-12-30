import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import postcss, {type Rule, type Declaration} from "postcss";
const root=postcss.parse(fs.readFileSync("app/admin/(dashboard)/admin.css","utf8"));
function getRule(from:postcss.Root, selector:string):Rule {
  let hit:Rule|undefined;
  from.walkRules(rule=>{if(rule.selector.replace(/\r\n/g,"\n")===selector.replace(/\r\n/g,"\n")&&!hit)hit=rule;});
  assert.ok(hit,"Missing CSS rule: "+selector);
  return hit;
}
function decl(rule:Rule, name:string) {
  return rule.nodes.find((n):n is Declaration=>n.type==="decl"&&n.prop===name);
}
const flat=[[".cf-panel,\n.cf-metric",root],[".cf-admin .cf-kpi-card",root],[".cf-media-card",root],
  [".cf-menu-location-card",root],[".cf-profile-details > div",root],[".cf-admin .cf-flat-section",root],
  [".statusBar",postcss.parse(fs.readFileSync("app/admin/(dashboard)/article-reader/reader-settings.module.css","utf8"))],
  [".card",postcss.parse(fs.readFileSync("components/admin/AdminSmtpProviders.module.css","utf8"))],
  [".section",postcss.parse(fs.readFileSync("components/admin/ApiPermissionsPicker.module.css","utf8"))]] as const;
test("main admin panels and special admin surfaces have no border or shadow",()=>{
  for(const [selector,source] of flat){
    const rule=getRule(source,selector);
    assert.equal(decl(rule,"border")?.value,"0",selector);
    assert.equal(decl(rule,"box-shadow")?.value,"none",selector);
  }
});
test("input outlines, inner table dividers, controls and overlay boundaries remain",()=>{
  assert.match(decl(getRule(root,".cf-admin .cf-input,\n.cf-admin .cf-select,\n.cf-admin .cf-textarea"),"border")?.value??"",/^1px solid/);
  assert.match(decl(getRule(root,".cf-data-table :is(th, td)"),"border-top")?.value??"",/^1px solid/);
  assert.match(decl(getRule(root,".cf-admin details > summary:focus-visible"),"outline")?.value??"",/^2px solid/);
  assert.match(decl(getRule(root,".cf-admin .cf-modal-panel"),"box-shadow")?.value??"",/^0 20px/);
});
