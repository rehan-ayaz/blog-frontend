import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { taxonomyPageCount, taxonomyPageHref, taxonomyPageLinks, taxonomyPageSize, parseTaxonomyPage } from "../lib/taxonomy-pagination";
import { resolveListingSeo } from "../backend/src/seo-listing";

test("taxonomy pages validate positive bounded integers before querying the API", () => {
  assert.equal(parseTaxonomyPage(undefined), 1);
  assert.equal(parseTaxonomyPage("2"), 2);
  assert.equal(parseTaxonomyPage("1000000"), 1000000);
  for (const value of ["", "0", "-1", "01", "2.5", "1e2", "Infinity", " 2", "1000001", "99999999999999", ["2", "3"]]) {
    assert.equal(parseTaxonomyPage(value), null);
  }
});

test("21 and 41 post fixtures produce valid next/previous pages without changing the live database", () => {
  for (const kind of ["category", "tag"] as const) {
    for (const count of [0, 20, 21, 41]) {
      const fixture = Array.from({ length: count }, (_, index) => index + 1);
      const totalPages = taxonomyPageCount(fixture.length);
      assert.equal(totalPages, Math.max(1, Math.ceil(count / 20)));
      const pages = Array.from({ length: totalPages }, (_, index) => fixture.slice(index * taxonomyPageSize, (index + 1) * taxonomyPageSize));
      assert.deepEqual(pages.flat(), fixture);
      if (count > 20) {
        assert.equal(pages[0]?.length, 20);
        assert.equal(pages[1]?.[0], 21);
        assert.ok(taxonomyPageHref(kind, "example", 2).endsWith("?page=2"));
      }
      assert.equal(taxonomyPageHref(kind, "example", 1), "/" + kind + "/example");
    }
  }
});

test("navigation is compact and always includes the current page and limits", () => {
  assert.deepEqual(taxonomyPageLinks(1, 2), [1, 2]);
  assert.deepEqual(taxonomyPageLinks(2, 3), [1, 2, 3]);
  assert.deepEqual(taxonomyPageLinks(500000, 1000000), [1, "gap", 499999, 500000, 500001, "gap", 1000000]);
  assert.equal(taxonomyPageCount(Number.MAX_SAFE_INTEGER), 1000000);
});

test("default paginated canonicals are distinct and explicitly configured canonicals remain authoritative", () => {
  for (const kind of ["category", "tag"] as const) {
    const path = taxonomyPageHref(kind, "ar & tax", 2);
    assert.equal(path, "/" + kind + "/ar%20%26%20tax?page=2");
    assert.equal(resolveListingSeo({title:"Example",path}).canonicalUrl, path);
    assert.equal(resolveListingSeo({title:"Example",path,seoControls:{canonicalUrl:"https://example.org/preferred"}}).canonicalUrl, "https://example.org/preferred");
    assert.equal(resolveListingSeo({title:"Example",path,postCount:0}).robotsMeta, "noindex,follow");
  }
});

test("both server routes use API page/total and render shared controls; API ordering is deterministic", () => {
  for (const kind of ["category", "tag"] as const) {
    const source = readFileSync("app/(public)/" + kind + "/[slug]/page.tsx", "utf8");
    assert.ok(source.includes("getPublishedPosts({ " + kind + ": slug, page, limit: taxonomyPageSize })"));
    assert.ok(source.includes("items: posts, total"));
    assert.ok(source.includes("if (page > totalPages) notFound()"));
    assert.ok(source.includes("path: taxonomyPageHref("));
    assert.ok(source.includes("<TaxonomyPagination"));
  }
  const nav = readFileSync("components/public/TaxonomyPagination.tsx", "utf8");
  assert.match(nav, /page > 1 \?/);
  assert.match(nav, /page < totalPages \?/);
  assert.match(nav, /aria-current="page"/);
  assert.match(readFileSync("backend/src/routes/posts.ts", "utf8"), /ORDER BY p\.published_at DESC NULLS LAST, p\.id DESC/);
});