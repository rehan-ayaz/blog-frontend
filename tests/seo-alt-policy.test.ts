import assert from "node:assert/strict";
import test from "node:test";
import { analyzeSeo } from "../backend/src/seo-analysis";
const row = {kind:"post" as const,title:"A page title",slug:"test",contentHtml:"<p>Useful body.</p><a href='/about'>About</a>",featuredImage:"/cover.jpg",status:"published"};
test("featured title fallback is a warning; descriptive media alt earns full credit",()=>{
  const warning=analyzeSeo(row), generic=analyzeSeo({...row,featuredImageAlt:"cover.jpg"});
  const good=analyzeSeo({...row,featuredImageAlt:"A red vehicle parked near a tree"});
  assert.equal(warning.checks.find(c=>c.id==="featured-alt")?.status,"warn");
  assert.equal(generic.checks.find(c=>c.id==="featured-alt")?.status,"warn");
  assert.equal(good.checks.find(c=>c.id==="featured-alt")?.status,"pass");
  assert.ok(good.score!>warning.score!);
});
test("inline decorative alt is allowed but a generic description warns and missing link alt fails",()=>{
  const run=(html:string)=>analyzeSeo({...row,contentHtml:html}).checks.find(c=>c.id==="img-alt")?.status;
  assert.equal(run('<img src="/shape.svg" alt="">'),"pass");
  assert.equal(run('<img src="/cover.jpg" alt="photo">'),"warn");
  assert.equal(run('<img src="/cover.jpg">'),"fail");
  assert.equal(run('<a href="/about"><img src="/shape.svg" alt=""></a>'),"fail");
});
