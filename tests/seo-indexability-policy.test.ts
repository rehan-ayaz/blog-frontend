import assert from "node:assert/strict";
import test from "node:test";
import { privateResourcePrefixes } from "../lib/indexing-policy";
import {googlebotCrawlAllowed} from "../backend/src/seo-robots-policy";
import {analyzeSeo} from "../backend/src/seo-analysis";
import {archiveSeoFields, publicMetadata} from "../lib/public-metadata";
import robots from "../app/robots";
import sitemap from "../app/sitemap";

test("robots policy uses crawler groups, specificity, wildcards, anchors and allow ties",()=>{
  const rules="User-agent: *\nDisallow: /\nUser-agent: Googlebot\nDisallow: /blog/*\nAllow: /blog/same$\nDisallow: /tag/\nAllow: /tag/\nUser-agent: googlebot\nDisallow: /private";
  assert.equal(googlebotCrawlAllowed(rules,"/"),true);
  assert.equal(googlebotCrawlAllowed(rules,"/blog/same"),true);
  assert.equal(googlebotCrawlAllowed(rules,"/blog/same-other"),false);
  assert.equal(googlebotCrawlAllowed(rules,"/tag/test"),true);
  assert.equal(googlebotCrawlAllowed(rules,"/private"),false);
  assert.equal(googlebotCrawlAllowed("User-agent: *\nDisallow: /%70rivate","/private"),false);
  assert.equal(googlebotCrawlAllowed("User-agent: *\nDisallow:","/"),true);
  assert.equal(googlebotCrawlAllowed(undefined,"/admin"),false);
});
test("empty archive can be browsed but receives noindex, automatically reverses on publish",()=>{
  for(const kind of ["category","tag"] as const) {
    const fields=archiveSeoFields(kind,"test",{name:"Test",post_count:2,published_post_count:0});
    const count=kind==="category"?0:fields.postCount;
    const empty=publicMetadata({...fields,postCount:count,globalIndexEnabled:true});
    assert.equal((empty.robots as {index:boolean}).index,false);
    const available=publicMetadata({...fields,postCount:1,globalIndexEnabled:true});
    assert.equal((available.robots as {index:boolean}).index,true);
    const report=analyzeSeo({kind,title:"Test",slug:"test",status:"published",postCount:0,sitemapListed:false});
    assert.equal(report.score,null);
    assert.equal(report.checks.find(c=>c.id==="sitemap")?.status,"na");
  }
});
test("robots crawl block is reported independently from noindex and sitemap eligibility",async t=>{
  const rules="User-agent: *\nDisallow: /blog/private";
  const report=analyzeSeo({kind:"post",title:"Test",slug:"private",status:"published",robotsMeta:"index,follow",robotsTxt:rules,sitemapListed:false});
  assert.equal(report.checks.find(c=>c.id==="robots-txt")?.status,"fail");
  assert.equal(report.checks.find(c=>c.id==="robots-meta")?.status,"pass");
  assert.equal(report.checks.find(c=>c.id==="sitemap")?.status,"na");
  t.mock.method(globalThis,"fetch",async(input:RequestInfo|URL)=>String(input).includes("robots")?new Response(JSON.stringify({content:rules,allowIndex:true})):new Response("",{status:503}));
  const rendered=await robots();
  const groups=Array.isArray(rendered.rules)?rendered.rules:[rendered.rules];
  assert.deepEqual(groups[0]?.disallow,["/blog/private",...privateResourcePrefixes]);
  assert.ok(groups[0]?.allow?.includes("/admin"));
  assert.deepEqual(await sitemap(),[]);
});
