import assert from "node:assert/strict";
import test from "node:test";
import {buildSearchSnippet, highlightSearchTerms, searchPreviewDevices, previewArchiveImagePath, selectPreviewArchiveImages} from "../lib/search-snippet-preview";
const base={title:"Example article",siteTitle:"ContentFlow \u2014 Minimal Blog & Magazine",siteUrl:"https://example.com",path:"/blog/example",slug:"example"};

test("search preview follows the draft title template, description, path, site brand, favicon and selected image",()=>{
  const value=buildSearchSnippet({...base,metaTitle:"{{title}} | ContentFlow",metaDescription:"About {{slug}}",keyword:"example",favicon:"/brand.png",featuredImage:"/cover.png",socialImage:"/og.png"});
  assert.equal(value.title,"Example article | ContentFlow");
  assert.equal(value.description,"About example");
  assert.equal(value.query,"example");
  assert.equal(value.url,"https://example.com/blog/example");
  assert.equal(value.name,"ContentFlow");
  assert.equal(value.favicon,"/brand.png");
  assert.deepEqual(value.images,["/cover.png","/og.png"]);
  assert.deepEqual(searchPreviewDevices,["desktop","tablet","mobile"]);
});
test("missing metadata uses a genuine excerpt, body text is illustrative and unsafe images are rejected",()=>{
  assert.equal(buildSearchSnippet({...base,excerpt:"An excerpt"}).descriptionSource,"excerpt");
  const value=buildSearchSnippet({...base,contentHtml:"<div>Real &amp; useful content.</div><script>hidden</script><p hidden>secret</p>",featuredImage:"javascript:alert(1)",socialImage:"/og.png",favicon:""});
  assert.equal(value.description,"Real & useful content.");
  assert.equal(value.descriptionSource,"body");
  assert.deepEqual(value.images,["/og.png"]);
  assert.equal(value.favicon,undefined);
});
test("automatic result image comes from relevant visible content only",()=>{
  assert.deepEqual(buildSearchSnippet({...base,contentHtml:'<p hidden><img src="/hidden.png"></p><img src="/inline.png">'}).images,["/inline.png"]);
  assert.equal(previewArchiveImagePath("category","news & tips"),"/api/posts?limit=8&category=news%20%26%20tips");
  assert.equal(previewArchiveImagePath("tag","news"),"/api/posts?limit=8&tag=news");
  assert.equal(previewArchiveImagePath("author","9"),"/api/posts?limit=8&author=9");
  assert.equal(previewArchiveImagePath("form","contact"),undefined);
  assert.deepEqual(selectPreviewArchiveImages([{featured_image:"/recent.png"},{featured_image:"/hero.png",is_featured:true},{featured_image:"javascript:bad"}],true),["/hero.png","/recent.png"]);
});
test("advanced settings are respected without presenting actual Google indexing as confirmed",()=>{
  const value=buildSearchSnippet({...base,canonical:"/another",metaDescription:"This is an excerpt",noindex:true,noSnippet:true,hideImage:true,featuredImage:"/cover.png"});
  assert.equal(value.description,"");
  assert.equal(value.descriptionSource,"disabled");
  assert.equal(value.canonical,"https://example.com/another");
  assert.equal(value.noindex,true);
  assert.deepEqual(value.images,[]);
  assert.equal(buildSearchSnippet({...base,metaDescription:"abcdef",maxSnippet:3}).description,"abc\u2026");
  assert.deepEqual(highlightSearchTerms("Example article: example.","example").filter(p=>p.match).map(p=>p.text),["Example","example"]);
});
