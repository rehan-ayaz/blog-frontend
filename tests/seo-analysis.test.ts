import assert from "node:assert/strict";
import test from "node:test";
import { analyzeSavedSeo, analyzeSeo, seoCategories } from "../backend/src/seo-analysis";
import { archiveSeoFields, publicContentMetadata } from "../lib/public-metadata";

const article = {
  kind: "post" as const,
  title: "Home energy upgrades",
  slug: "home-energy-upgrades",
  contentHtml: '<p>Practical tips.</p><a href="/blog/insulation">Insulation guide</a>',
  excerpt: "Practical changes that can improve energy efficiency at home."
};

test("a short article can pass its relevant checks without a density or word count target", () => {
  const result = analyzeSeo(article);
  assert.equal(result.profile, "Article");
  assert.equal(result.score, 100);
  assert.equal(result.checks.some(({ id, status }) => ["img-alt", "word-count", "density", "external-links", "focus-topic"].includes(id) && (status === "pass" || status === "warn" || status === "fail")), false);
  assert.equal(result.internalLinksCount, 1);
  assert.ok(result.wordCount > 0 && result.wordCount < 300);
  const expected = analyzeSavedSeo({ ...article, content_html: article.contentHtml }, "post");
  assert.deepEqual(expected, result);
});

test("homepage, contact and legal pages use technical checks", () => {
  for (const [kind, slug, profile] of [
    ["homepage", "", "Homepage"],
    ["page", "contact", "Contact"],
    ["page", "privacy-policy", "Legal page"],
    ["page", "terms-and-conditions", "Legal page"]
  ] as const) {
    const result = analyzeSeo({ kind, slug, title: profile, metaDescription: "A specific summary." });
    assert.equal(result.profile, profile);
    assert.deepEqual(result.checks.filter(c => c.group === "content").map(({ id }) => id), ["meta-title", "meta-desc"]);
    assert.equal(result.checks.find(({ id }) => id === "canonical")?.status, "pass");
    assert.equal(result.score, 100);
  }
  const landing = analyzeSeo({ kind: "page", title: "Services", slug: "services", template: "landing", contentHtml: "<p>Our services</p>" });
  assert.equal(landing.profile, "Landing page");
  assert.ok(landing.checks.some(({ id }) => id === "content"));
});

test("intentionally excluded content is N/A and unpublished editorial work can still be scored", () => {
  for (const override of [
    { robotsMeta: "NOINDEX, follow" }, { robotsMeta: "none" }, { status: "trash" },
    { status: "archived" }, { status: "private" }, { canonicalUrl: "/blog/another-article" }
  ]) {
    const result = analyzeSeo({ ...article, ...override });
    assert.equal(result.score, null);
    assert.ok(result.unavailable);
    assert.equal(result.applicableWeight, 0);
  }
  const page = analyzeSeo({ kind: "page", title: "Contact", slug: "contact", robotsMeta: "noindex" });
  assert.equal(page.score, null);
  assert.equal(analyzeSeo({ ...article, status: "draft" }).score, 100);
  assert.equal(analyzeSeo({ ...article, status: "scheduled" }).score, 100);
});

test("checks classify links by parsed URL, allow decorative alt, and escape focus phrases literally", () => {
  const result = analyzeSeo({
    ...article,
    focusKeyword: "C++",
    contentHtml: '<p>C++ setup guide</p><img src="/decorative.jpg" alt=""><img src="/diagram.jpg"><a href = "/blog/guide">Guide</a>' +
      '<a href="/blog/home-energy-upgrades#section">Same page</a><a href="https://example.org/?ref=http://localhost:3000">Source</a>'
  });
  assert.equal(result.checks.find(({ id }) => id === "focus-topic")?.status, "pass");
  assert.equal(result.checks.find(({ id }) => id === "img-alt")?.detail.startsWith("1 missing; 1 empty"), true);
  assert.equal(result.internalLinksCount, 1);
  assert.equal(result.externalLinksCount, 1);
  assert.equal(analyzeSeo({ ...article, canonicalUrl: "javascript:alert(1)" }).checks.find(({ id }) => id === "canonical")?.status, "fail");
});

test("editor categories and pillar partial scores use real content without changing the primary score", () => {
  const paragraph = ["home energy", "home energy", "home energy", ...Array.from({ length: 700 }, () => "insulation")].join(" ");
  const input = {
    ...article, pillar: true, focusKeyword: "home energy",
    contentHtml: `<h2>Insulation</h2><p>${paragraph}</p><img src="/example.jpg" alt="Insulation guide"><img src="/example.jpg" alt="Insulation guide">`,
  };
  const primary = analyzeSeo(input);
  const multi = analyzeSeo({ ...input, secondaryKeywords: "insulation, not covered, HOME ENERGY, Insulation" });
  assert.equal(multi.score, primary.score);
  assert.deepEqual(multi.checks, primary.checks);
  assert.deepEqual(multi.secondaryKeywordChecks.map(({ keyword, content }) => [keyword, content]), [["insulation", true], ["not covered", false]]);
  for (const category of seoCategories) assert.ok(multi.checks.some(check => check.category === category));
  const check = (id: string) => multi.checks.find(item => item.id === id);
  assert.equal(check("word-count")?.status, "partial");
  assert.equal(check("pillar-density")?.status, "partial");
  assert.equal(check("media-usage")?.fraction, 0.25);
  assert.equal(multi.contentQualityScore, 20);
  assert.equal(analyzeSeo({ ...input, pillar: false }).contentQualityScore, null);
});

test("public metadata resolves templates and publishes independent twitter and robots directives", () => {
  const metadata = publicContentMetadata({
    title: "A topic", slug: "a-topic", excerpt: "An editorial summary.",
    meta_title: "{{title}} guide", meta_description: "{{excerpt}}",
    og_title: "Facebook title", og_image: "/images/facebook.png", robots_meta: "noindex,nofollow",
    canonical_url: "https://example.com/guide", schema_type: "NewsArticle",
    seo_options: { twitterUseFacebook: false, twitterTitle: "X title", twitterImage: "/images/x.png", maxSnippet: 50, noNewsIndex: true },
  }, "/blog/a-topic", { title: "Fallback" });
  assert.equal(metadata.title, "A topic guide");
  assert.equal(metadata.description, "An editorial summary.");
  assert.equal(metadata.alternates?.canonical, "https://example.com/guide");
  assert.equal(metadata.other?.["googlebot-news"], "noindex");
  assert.deepEqual(metadata.robots, { index: false, follow: false, noarchive: undefined, noimageindex: undefined,
    nosnippet: undefined, "max-snippet": 50, "max-video-preview": undefined, "max-image-preview": undefined });
  assert.equal(metadata.openGraph?.title, "Facebook title");
  assert.equal(metadata.twitter?.title, "X title");
  assert.deepEqual(metadata.twitter?.images, ["/images/x.png"]);
  assert.equal(archiveSeoFields("category", "news", { name: "News", meta_title: "Latest news" }).title, "Latest news");
  assert.equal(archiveSeoFields("tag", "guides", { name: "Guides" }).path, "/tag/guides");
});
