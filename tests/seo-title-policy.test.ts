import assert from "node:assert/strict";
import test from "node:test";
import { publishedSeoTitle, defaultSiteTitle } from "../backend/src/seo-title";
import { analyzeSeo, readPublishedSeo } from "../backend/src/seo-analysis";
import { publicContentMetadata, publicMetadata } from "../lib/public-metadata";
test("final site title matches metadata, preserves custom brand and avoids repeated suffix",()=>{
  assert.equal(publishedSeoTitle("Guide",defaultSiteTitle),"Guide | ContentFlow");
  for (const dash of ["-", "\u2013", "\u2014"]) {
    const site = "ContentFlow " + dash + " Minimal Blog & Magazine";
    assert.equal(publishedSeoTitle("Privacy Policy | ContentFlow",site),"Privacy Policy | ContentFlow");
    assert.equal(publishedSeoTitle("Privacy Policy",site),"Privacy Policy | ContentFlow");
  }
  assert.equal(publishedSeoTitle("Guide | Other Brand","Custom brand"),"Guide | Other Brand | Custom brand");
  assert.equal(publishedSeoTitle("Guide | Brand","Brand"),"Guide | Brand");
  assert.equal(publishedSeoTitle("Brand","Brand"),"Brand");
  assert.equal(publishedSeoTitle("","Brand"),"");
  const title = "A".repeat(56), siteTitle = "Custom brand";
  const metadata = publicContentMetadata({title},"/blog/test",{title},false,true,siteTitle);
  assert.deepEqual(metadata.title,{absolute:title+" | Custom brand"});
  assert.equal(metadata.openGraph?.title,title);
  const report=analyzeSeo({kind:"post",title,slug:"test",siteTitle,contentHtml:"<p>Example body</p>",status:"published"});
  const observed=analyzeSeo({kind:"post",title,slug:"test",siteTitle,contentHtml:"<p>Example body</p>",status:"published",observation:readPublishedSeo('<title>'+title+' | Custom brand</title><link rel="canonical" href="/blog/test">',"http://localhost:3000/blog/test",null)});
  assert.equal(report.checks.find(c=>c.id==="meta-title")?.status,"warn");
  assert.equal(report.checks.find(c=>c.id==="meta-title")?.detail,observed.checks.find(c=>c.id==="meta-title")?.detail);
  assert.deepEqual(publicMetadata({title:"Brand",path:"/",siteTitle:"Brand"}).title,{absolute:"Brand"});
});
