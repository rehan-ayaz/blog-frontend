import assert from "node:assert/strict";
import test from "node:test";
import {
  buildArticleJsonLd,
  buildBreadcrumbJsonLd,
  buildFaqJsonLd,
  buildOrganizationJsonLd,
  buildPostJsonLd,
  buildWebsiteJsonLd,
  validateGeneratedSchema,
  serializeJsonLd,
  getPostFaqs,
  validateJsonLd
} from "../lib/seo";
import { FALLBACK_POSTS } from "../lib/fallback-data";
import { readSchemaSettings, schemaSettingsInput } from "../backend/src/seo-schema";

test("WebSite and Organization JSON-LD schemas are valid", () => {
  const site = buildWebsiteJsonLd();
  assert.equal(site["@context"], "https://schema.org");
  assert.equal(site["@type"], "WebSite");
  assert.ok(site.potentialAction);
  assert.ok(site.potentialAction.target.includes("{search_term_string}"));

  const org = buildOrganizationJsonLd();
  assert.equal(org["@type"], "Organization");
  assert.equal(org.name, "ContentFlow");
});

test("Article, BreadcrumbList, and conditional FAQPage JSON-LD schemas are valid", () => {
  const postWithFaq = FALLBACK_POSTS[0]!;
  const article = buildArticleJsonLd(postWithFaq);
  assert.equal(article["@type"], "BlogPosting");
  assert.equal(article.headline, postWithFaq.title);

  const bc = buildBreadcrumbJsonLd([
    { name: "Home", url: "/" },
    { name: postWithFaq.title, url: `/blog/${postWithFaq.slug}` }
  ]);
  assert.equal(bc["@type"], "BreadcrumbList");
  assert.equal(bc.itemListElement.length, 2);

  const faq = buildFaqJsonLd(postWithFaq.faqs);
  assert.ok(faq);
  assert.equal(faq["@type"], "FAQPage");
  assert.equal(faq.mainEntity.length, postWithFaq.faqs.length);

  assert.equal(buildFaqJsonLd([]), null);
});

test("schema settings validate new values and preserve valid legacy fields", () => {
  const legacy = readSchemaSettings({ org_name: "Example News", org_logo: "mailto:test@example.test", enable_website_search: false });
  assert.equal(buildOrganizationJsonLd(legacy).name, "Example News");
  assert.match(buildOrganizationJsonLd(legacy).logo ?? "", /\/images\/logo\.svg$/);
  assert.equal(buildWebsiteJsonLd(legacy).potentialAction, undefined);
  assert.equal(schemaSettingsInput.safeParse({ person_url: "//example.test" }).success, false);
  assert.equal(schemaSettingsInput.safeParse({ custom_global_jsonld: "{}" }).success, false);
});

test("a published video post keeps video markup alongside an article with its canonical URL", () => {
  const post = {
    ...FALLBACK_POSTS[0]!,
    schema_type: "VideoObject" as const,
    content_html: '<video src="https://example.test/video.mp4"></video>',
    canonical_url: "https://example.test/blog/preferred",
    published_at: "2026-02-01T12:00:00.000Z"
  };
  const schemas = buildPostJsonLd(post, readSchemaSettings({ default_post_schema: "Article" }));
  assert.equal(schemas.video?.["@type"], "VideoObject");
  assert.equal(schemas.article["@type"], "Article");
  assert.equal(schemas.article.mainEntityOfPage?.["@id"], post.canonical_url);
  assert.equal(schemas.article.datePublished, post.published_at);
  assert.deepEqual(validateGeneratedSchema(schemas.article), []);
  assert.deepEqual(validateGeneratedSchema(schemas.video!), []);
  assert.deepEqual(validateGeneratedSchema(schemas.breadcrumb!), []);
  assert.deepEqual(validateGeneratedSchema(schemas.faq!), []);
});

test("schema follows saved post and settings updates, including removed FAQs and breadcrumbs", () => {
  const original = FALLBACK_POSTS[0]!;
  const post = {
    ...original, title: "Updated title", published_at: null,
    faqs: [{ question: " ", answer: "Ignored" }, { question: "Updated question", answer: "Updated answer" }]
  };
  assert.equal(getPostFaqs(post).length, 1);
  const settings = readSchemaSettings({ enable_breadcrumb: false, org_name: "Updated publisher" });
  const result = buildPostJsonLd(post, settings);
  assert.equal(result.article.headline, post.title);
  assert.equal(result.article.publisher?.name, "Updated publisher");
  assert.equal(result.article.datePublished, undefined);
  assert.match(validateGeneratedSchema(result.article).join(), /Publication date/);
  assert.equal(result.breadcrumb, null);
  assert.equal(result.faq?.mainEntity[0]?.acceptedAnswer.text, "Updated answer");
  assert.equal(buildPostJsonLd({ ...post, faqs: [] }, settings).faq, null);
});

test("schema checks reject malformed fields and escape script closing tags", () => {
  assert.match(validateGeneratedSchema(buildBreadcrumbJsonLd([{ name: "Home", url: "/" }])).join(), /at least two/);
  assert.match(validateGeneratedSchema({ ...buildWebsiteJsonLd(), url: "javascript:alert(1)" }).join(), /Website URL/);
  assert.match(validateGeneratedSchema({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: [] }).join(), /accepted answer/);
  assert.equal(validateJsonLd('{"@context":true,"@type":"Article"}').valid, false);
  assert.equal(validateJsonLd('{"@context":"https://schema.org","@type":[]}').valid, false);
  const payload = { "@context": "https://schema.org", "@type": "Article", headline: "</script>" };
  const serialized = serializeJsonLd(payload);
  assert.equal(serialized.includes("</script>"), false);
  assert.deepEqual(JSON.parse(serialized), payload);
});
