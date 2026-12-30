import assert from "node:assert/strict";
import test from "node:test";
import { analyzeSeo, readPublishedSeo } from "../backend/src/seo-analysis";
import { publicContentMetadata } from "../lib/public-metadata";
const base={kind:"page" as const, title:"Example page",slug:"example",status:"published",ogImage:"/og.png",twitterUseFacebook:false};
test("independent X image falls back to valid featured or OG image, and both card types are accurate",()=>{
  for (const card of ["summary","summary_large_image"] as const) {
    const seo_options={twitterUseFacebook:false,twitterCard:card,twitterTitle:"X differs",twitterDescription:"Separate share description"};
    const meta=publicContentMetadata({title:base.title,og_image:"/og.png",seo_options},"/example",{title:base.title});
    assert.equal(meta.twitter && "card" in meta.twitter ? meta.twitter.card : undefined,card);
    assert.deepEqual(meta.twitter?.images,["/og.png"]);
    assert.equal(meta.twitter?.title,"X differs");
    assert.deepEqual(meta.openGraph?.images,[{url:"/og.png"}]);
    assert.equal(analyzeSeo({...base,twitterCard:card}).checks.find(c=>c.id==="twitter-card")?.status,"pass");
  }
  const empty={...base,ogImage:undefined,twitterCard:"summary_large_image"};
  assert.equal(analyzeSeo(empty).checks.find(c=>c.id==="twitter-card")?.status,"warn");
  assert.equal(analyzeSeo({...empty,twitterCard:"summary"}).checks.find(c=>c.id==="twitter-card")?.status,"pass");
  const observed=readPublishedSeo('<meta property="og:image" content="/og.png"><meta name="twitter:card" content="summary_large_image"><link rel="canonical" href="/example">',"http://localhost:3000/example",null);
  const audit=analyzeSeo({...base,observation:observed});
  assert.equal(audit.checks.find(c=>c.id==="twitter-card")?.status,"pass");
  assert.match(audit.checks.find(c=>c.id==="twitter-image")!.detail,/Open Graph supplies/);
  const separate=publicContentMetadata({title:base.title,featured_image:"/cover.png",og_image:"/og.png",seo_options:{twitterUseFacebook:false,twitterImage:"/x.png"}},"/example",{title:base.title});
  assert.deepEqual(separate.twitter?.images,["/x.png"]);
});
