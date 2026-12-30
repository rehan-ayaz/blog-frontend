import assert from "node:assert/strict";
import test from "node:test";
import { privateResourcePrefixes } from "../lib/indexing-policy";
import { analyzeSeo, readPublishedSeo } from "../backend/src/seo-analysis";
import { publicContentMetadata } from "../lib/public-metadata";
import robots from "../app/robots";
import sitemap from "../app/sitemap";
const row = {kind:"post" as const,title:"Test article title",slug:"test",contentHtml:"<p>Article body.</p>",status:"published"};

test("global indexability overrides individual index while individual noindex survives global enable", () => {
  const blocked=analyzeSeo({...row,globalIndexEnabled:false,robotsMeta:"index,follow",sitemapListed:false});
  assert.equal(blocked.score,null);
  assert.equal(blocked.checks.find(c=>c.id==="sitemap")?.status,"na");
  assert.equal(analyzeSeo({...row,globalIndexEnabled:true,robotsMeta:"noindex"}).score,null);
  assert.notEqual(analyzeSeo({...row,globalIndexEnabled:true}).score,null);
  const meta=publicContentMetadata({title:"test",robots_meta:"index,nofollow"},"/blog/test",{title:"test"},false,false);
  assert.equal((meta.robots as {index:boolean;follow:boolean}).index,false);
  assert.equal((meta.robots as {index:boolean;follow:boolean}).follow,false);
  const individual=publicContentMetadata({title:"test",robots_meta:"noindex,follow"},"/blog/test",{title:"test"},false,true);
  assert.equal((individual.robots as {index:boolean}).index,false);
  const obs=readPublishedSeo('<link rel="canonical" href="/blog/test"><meta name="robots" content="index,follow">',"http://localhost:3000/blog/test",null);
  assert.match(analyzeSeo({...row,globalIndexEnabled:false,observation:obs}).checks.find(c=>c.id==="indexability")!.detail,/does not contain noindex/);
});
test("globally disabled robots allows public crawl while sitemap contains no root or content URLs", async (t) => {
  t.mock.method(globalThis,"fetch",async (input: RequestInfo | URL)=>new Response(JSON.stringify(String(input).includes("robots")?
    {allowIndex:false,content:"User-agent: *\\nDisallow: /"} : {allowIndex:false,posts:[],pages:[],categories:[],tags:[],authors:[]}),{status:200}));
  const output=await robots();
  assert.deepEqual(output.rules,{userAgent:"*",allow:"/",disallow:[...privateResourcePrefixes]});
  assert.equal(output.sitemap,undefined);
  assert.deepEqual(await sitemap(),[]);
});
