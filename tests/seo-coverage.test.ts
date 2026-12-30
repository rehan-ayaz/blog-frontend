import assert from "node:assert/strict";
import test from "node:test";
import { analyzeSavedSeo, readPublishedSeo, seoPublicPath, hasActiveSeoRedirect, weightedContentScore } from "../backend/src/seo-analysis";
import { readHomepageConfig } from "../backend/src/homepage";
import { analyzeArchiveSeo, analyzeListingSeo, homepageListingFields, blogListingFields } from "../lib/public-seo-audit";
import { authorSeoFields, formSeoFields } from "../lib/public-metadata";
import { buildAuthorProfileJsonLd, buildArticleJsonLd } from "../lib/seo";
import { FALLBACK_POSTS } from "../lib/fallback-data";

const row = { title: "Guide to energy upgrades", slug: "energy-upgrades", meta_title: "Guide to energy upgrades",
  meta_description: "Practical home energy ideas.", content_html: '<h2>Energy upgrades</h2><p>Helpful improvements.</p><a href="/about">About the team</a>',
  focus_keyword: "energy upgrades", featured_image: "/cover.png", featured_image_alt: "Energy upgrade diagram",
  seo_options: { twitterUseFacebook: false, twitterTitle: "Share title", twitterImage: "/x.png", twitterCard: "summary_large_image" as const }, status: "published" };

test("page and post apply the same applicable weighted content checks and independent social metadata", () => {
  const post = analyzeSavedSeo(row, "post");
  const page = analyzeSavedSeo(row, "page");
  assert.equal(page.score, post.score);
  assert.deepEqual(page.checks.filter(c => c.weight > 0).map(c => [c.id,c.weight,c.status]), post.checks.filter(c => c.weight > 0).map(c => [c.id,c.weight,c.status]));
  assert.equal(page.checks.find(c => c.id === "twitter-card")?.status, "pass");
  assert.equal(page.checks.find(c => c.id === "twitter-image")?.status, "pass");
  assert.equal(analyzeSavedSeo({ ...row, seo_options: { redirect: { status: 301 } } }, "page").score, null);
});

test("homepage, blog, categories, tags, authors and published forms are evaluated using applicable metadata only", () => {
  const cfg = readHomepageConfig({ homepage: { seo: { title: "Existing home", description: "Existing description" } } });
  assert.equal(cfg.seo.title, "Existing home");
  assert.equal(cfg.seo.blogTitle, "Blog");
  const results = [
    analyzeListingSeo("homepage", "", homepageListingFields(cfg.seo)),
    analyzeListingSeo("blog", "", blogListingFields(cfg.seo)),
    analyzeArchiveSeo("category", "energy", { name: "Energy", description: "Energy advice", image_url: "/cover.png", post_count: 2 }),
    analyzeArchiveSeo("tag", "green", { name: "Green", post_count: 0 }),
    analyzeListingSeo("author", "7", authorSeoFields({ id: 7, name: "Sample Author", bio: "Editorial writer." })),
    analyzeListingSeo("form", "inquiry", formSeoFields({ name: "Inquiry", slug: "inquiry", description: "Send a question." })),
  ];
  for (const result of results) {
    assert.deepEqual(result.checks.filter(c => c.group === "content").map(c => c.id), ["meta-title", "meta-desc"]);
    assert.equal(result.applicableWeight, result === results[3] ? 0 : 32);
    assert.equal(result.checks.find(c => c.id === "canonical")?.status, "pass");
  }
  assert.equal(results[3]?.checks.find(c => c.id === "archive-content")?.status, "warn");
  assert.equal(results[3]?.score,null);
  assert.equal(seoPublicPath("author", "7"), "/author/7");
  assert.equal(seoPublicPath("form", "inquiry"), "/forms/inquiry");
  assert.equal(seoPublicPath("blog", ""), "/blog");
});

test("published inspection checks actual title, description and Twitter image rather than stored assumptions", () => {
  const obs = readPublishedSeo('<html><head><title>Live title</title><link rel="canonical" href="/energy-upgrades"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="/share.jpg"></head></html>',
    "http://localhost:3000/energy-upgrades", null);
  const result = analyzeSavedSeo(row, "page", { observation: obs });
  assert.equal(obs.title, "Live title");
  assert.equal(result.checks.find(c => c.id === "meta-desc")?.status, "warn");
  assert.equal(result.checks.find(c => c.id === "twitter-card")?.status, "pass");
});

test("article author and public author profile share a canonical identity", () => {
  const profile = buildAuthorProfileJsonLd({ id: 42, name: "Editorial Author", bio: "Article writer." });
  const article = buildArticleJsonLd({ ...FALLBACK_POSTS[0]!, author_id: 42, author_name: "Editorial Author" });
  assert.equal(profile["@type"], "ProfilePage");
  assert.equal(profile.mainEntity["@type"], "Person");
  assert.equal(article.author.url, profile.url);
});


test("listing preview and table use the same normalized weights, actual published counts and stored controls",()=>{
 const tag={name:"Energy",description:"Practical energy advice",meta_title:"A guide to home energy efficiency",meta_description:"A detailed guide to energy efficiency for home owners, including practical advice and useful suggestions to make every upgrade more effective.",post_count:7,published_post_count:0,seo_controls:{}};
 const empty=analyzeArchiveSeo("tag","energy",tag);
 assert.equal(empty.score,null);
 assert.match(empty.unavailable??"",/Empty archive/);
 const active={...tag,published_post_count:3};
 const saved=analyzeArchiveSeo("tag","energy",active);
 const draft=analyzeListingSeo("tag","energy",{title:active.meta_title,description:active.meta_description,path:"/tag/energy",postCount:3,seoControls:active.seo_controls},{postCount:undefined});
 assert.equal(saved.score,draft.score);
 assert.equal(saved.applicableWeight,32);
 assert.equal(saved.score,weightedContentScore(saved.checks).score);
 const noindex=analyzeArchiveSeo("tag","energy",{...active,seo_controls:{robotsMeta:"noindex,follow"}});
 assert.equal(noindex.score,null);
 assert.equal(analyzeListingSeo("tag","energy",{title:active.meta_title,description:active.meta_description,path:"/tag/energy",postCount:0},{postCount:undefined}).score,null);
});
test("same redirect and robots eligibility applies to listings, posts, pages and observed analysis",()=>{
 const redirects=[{old_path:"/tag/energy/",is_active:true},{old_path:"/blog/energy/",is_active:false}];
 assert.equal(hasActiveSeoRedirect(redirects,"/tag/energy"),true);
 assert.equal(hasActiveSeoRedirect(redirects,"/blog/energy"),false);
 const archive=analyzeArchiveSeo("tag","energy",{name:"Energy",published_post_count:1},{redirectConfigured:hasActiveSeoRedirect(redirects,"/tag/energy")});
 assert.equal(archive.score,null);
 const blocked={robotsTxt:"User-agent: *\nDisallow: /"};
 assert.equal(analyzeSavedSeo(row,"post",blocked).score,null);
 assert.equal(analyzeSavedSeo(row,"page",blocked).score,null);
 assert.equal(analyzeListingSeo("homepage","",{title:"Home",path:"/"},blocked).score,null);
});
