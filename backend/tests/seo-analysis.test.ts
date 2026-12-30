import assert from "node:assert/strict";
import test from "node:test";
import { analyzeSavedSeo, analyzeSeo, exactPhraseCount, readPublishedSeo, weightedContentScore, type SeoAnalysisResult, type SeoCheckItem } from "../src/seo-analysis.js";

const content = '<h2>Orchard guide</h2><p>A small Orchard is lovely.</p><img src="/apple.webp" alt="Red apple"><img src="/shape.svg" alt=""><a href="/blog">Blog</a><a href="https://example.test/source">Source</a>';
const row = { title: "A practical orchard guide for gardeners", slug: "orchard-guide", content_html: content, meta_description: "A".repeat(140), focus_keyword: "orchard", status: "published", featured_image: "/apple.webp", featured_image_alt: "Red apple in the orchard" };
const check = (r: SeoAnalysisResult, id: string) => {
  const finding = r.checks.find(c => c.id === id);
  assert.ok(finding, id); return finding;
};
const issue = (id: string, weight: number, status: SeoCheckItem["status"], group: SeoCheckItem["group"] = "content"): SeoCheckItem => ({ id, weight, status, group, label: id, detail: "" });

test("weights apply 100/50/0 and exclude technical, social, informational and N/A", () => {
  const checks = [issue("a",20,"pass"),issue("b",12,"warn"),issue("c",8,"fail"),issue("d",7,"na"),issue("e",10,"info"),issue("f",99,"fail","technical"),issue("g",99,"fail","social")];
  assert.deepEqual(weightedContentScore(checks), { score:65, earned:26, applicableWeight:40 });
  assert.equal(weightedContentScore([issue("a",9,"na")]).score, null);
});
test("saved post and editor share a weighted content score; short useful copy has no word penalty", () => {
  const report = analyzeSavedSeo(row, "post");
  assert.deepEqual(report, analyzeSeo({ kind:"post", title:row.title, slug:row.slug, contentHtml:content, metaDescription:row.meta_description, focusKeyword:row.focus_keyword, status:row.status, featuredImage:row.featured_image, featuredImageAlt:row.featured_image_alt }));
  assert.equal(report.score, 100);
  assert.equal(check(report,"word-count").status,"info");
  assert.equal(check(report,"canonical").status,"pass");
  assert.equal(check(report,"featured-alt").status,"pass");
});
test("short valid metadata passes, long metadata warns and missing titles fail", () => {
  const short = analyzeSeo({ kind:"page", title:"Short title", slug:"short", metaDescription:"Short description" });
  assert.equal(check(short,"meta-title").status,"pass");
  assert.equal(check(short,"meta-desc").status,"pass");
  const blank = analyzeSeo({ kind:"page", title:" ", slug:"blank" });
  assert.equal(check(blank,"meta-title").status,"fail");
  assert.equal(check(blank,"meta-desc").status,"warn");
  assert.equal(check(blank,"focus-topic").status,"na");
});
test("focus matching uses Unicode boundaries, case and decoded HTML; repeats only warn", () => {
  assert.equal(exactPhraseCount("art Art, artwork earth art_2", "art"), 2);
  assert.equal(exactPhraseCount("Café CAFE\u0301! cafetería", "café"), 2);
  assert.equal(exactPhraseCount("Green \n  Tea green tea!", "green tea"), 2);
  const matched = analyzeSeo({ kind:"page", title:"Article", slug:"tea", focusKeyword:"green tea", contentHtml:"<p>Green&nbsp;<strong>tea</strong> is served.</p>" });
  assert.equal(check(matched,"focus-topic").status,"pass");
  const repeated = analyzeSeo({ kind:"post", title:"Green tea, green tea", slug:"tea", focusKeyword:"green tea", contentHtml:"<p>Green tea green tea green tea.</p>" });
  assert.equal(check(repeated,"stuffing").status,"warn");
  assert.equal(check(repeated,"density").status,"info");
});
test("headings include the injected H1 except landing pages, and detect skips and missing H2", () => {
  const r = analyzeSavedSeo({...row,content_html:"<h1>A second H1</h1><h3>Skipped H2</h3><p>Text</p>"},"post");
  assert.match(check(r,"heading-structure").detail,/multiple H1s.*skipped.*no H2/);
  const landing = analyzeSavedSeo({...row,template:"landing",content_html:"<h1>First</h1><h2>Next</h2>"},"page");
  assert.equal(check(landing,"heading-structure").status,"pass");
});
test("alt text distinguishes decorative images, missing alt, and unnamed image links", () => {
  const r = analyzeSavedSeo({...row,content_html:'<img alt="" src="/ornament.png"><img src="/photo.jpg"><a href="/story"><img alt="" src="/link.png"></a>'},"post");
  assert.equal(check(r,"img-alt").status,"fail");
  assert.match(check(r,"img-alt").detail,/1 missing; 2 empty; 1 empty on image-only/);
  const r2 = analyzeSavedSeo({...row,content_html:'<a href="/story" aria-label="Story"><img alt="" src="/link.png"></a>'},"post");
  assert.equal(check(r2,"img-alt").status,"pass");
});
test("crawlable relative and external links are separate from broken markup and fragment actions", () => {
  const r = analyzeSavedSeo({...row,content_html:'<p>Text<a href="../related">R</a><a href="//example.test">E</a><a href="mailto:hi@example.test">M</a><a href="#anchor">A</a><a href="">B</a><a href="http://%">C</a><a href="javascript:void(0)">D</a></p>'},"post");
  assert.equal(r.internalLinksCount,1); assert.equal(r.externalLinksCount,1);
  assert.match(check(r,"link-quality").detail,/3 empty.*2 functional/);
});
test("noindex and alternate canonicals show N/A while preserving technical findings", () => {
  const allowed = analyzeSavedSeo(row,"post",{sitemapListed:true});
  const blocked = analyzeSavedSeo({...row,robots_meta:"noindex,follow"},"post",{sitemapListed:true});
  assert.equal(allowed.score,100);
  assert.equal(blocked.score,null);
  assert.match(blocked.unavailable ?? "", /noindex/);
  assert.equal(check(blocked,"indexability").status,"fail");
  assert.equal(check(blocked,"sitemap").status,"warn");
  const duplicate = analyzeSavedSeo({...row,canonical_url:"https://example.test/copy"},"post",{sitemapListed:true});
  assert.equal(duplicate.score,null);
  assert.equal(check(duplicate,"canonical").status,"warn");
  assert.equal(check(duplicate,"sitemap").status,"warn");
  const fragment = analyzeSavedSeo({...row,canonical_url:"/blog/orchard-guide#top"},"post");
  assert.equal(check(fragment,"canonical").status,"fail");
});
test("the public response surfaces header conflicts, social tags and validated schema", () => {
  const schema = {"@context":"https://schema.org","@graph":[
    {"@type":"Article",headline:"Orchard",author:{"@type":"Person",name:"Writer"},image:"https://cms.test/image",datePublished:"2026-12-19"},
    {"@type":"BlogPosting",headline:"Orchard",author:"Writer",image:"https://cms.test/image",datePublished:"2026-12-19"},
    {"@type":"BreadcrumbList",itemListElement:[{"@type":"ListItem",position:1,name:"Home",item:"https://cms.test/"},{"@type":"ListItem",position:2,name:"Orchard"}]},
    {"@type":"Organization",name:"CMS",url:"https://cms.test/",logo:"https://cms.test/logo"},
    {"@type":"WebSite",name:"CMS",url:"https://cms.test/"}
  ]};
  const html = '<link rel="canonical" href="/blog/orchard-guide"><meta name="robots" content="index,follow"><meta property="og:title" content="Orchard"><meta property="og:description" content="Guide"><meta property="og:image" content="/orchard.webp"><meta name="twitter:card" content="summary_large_image"><script type="application/ld+json">'+JSON.stringify(schema)+'</script>';
  const observation = readPublishedSeo(html,"https://cms.test/blog/orchard-guide","otherbot: noindex, googlebot: nofollow, noindex");
  const r = analyzeSavedSeo(row,"post",{observation,sitemapListed:true});
  assert.equal(check(r,"robots-header").status,"fail");
  assert.equal(check(r,"robots-meta").status,"pass");
  assert.equal(check(r,"sitemap").status,"warn");
  assert.equal(check(r,"schema").status,"pass");
  assert.match(check(r,"schema").detail,/Article, BlogPosting, BreadcrumbList, Organization, WebSite/);
  assert.equal(check(r,"twitter-card").status,"pass");
  for (const id of ["lcp","inp","cls"]) assert.equal(check(r,id).status,"na");
});
test("invalid JSON-LD and breadcrumbs fail, optional/no data stays out of the score", () => {
  const raw = '{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[]}';
  const malformed = analyzeSavedSeo({...row,custom_schema_json:"{"},"post");
  const brokenTrail = analyzeSavedSeo({...row,custom_schema_json:raw},"post");
  assert.equal(check(malformed,"schema").status,"fail");
  assert.equal(check(brokenTrail,"schema").status,"fail");
  assert.equal(malformed.score,100);
  const home = analyzeSeo({kind:"homepage",title:"An editor-selected stories homepage",slug:"",metaDescription:"M".repeat(130)});
  assert.equal(home.score,100);
  assert.equal(home.applicableWeight,32);
  assert.equal(home.checks.some(c => c.id === "heading-structure"),false);
});
