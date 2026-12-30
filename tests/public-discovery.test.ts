import assert from "node:assert/strict";
import test from "node:test";
import { articlePlainText, loadPublishedPage, readPage, renderFullIndex, renderIndex } from "../lib/llms-export";
import { optionalSocialImage, publicMetadata } from "../lib/public-metadata";

test("archive page numbers validate and published inventory remains discoverable beyond 50 items", async () => {
  const site = "https://published.example";
  const item = { title: "Sample article", slug: "sample-article", excerpt: "Published excerpt" };
  assert.equal(readPage(new URLSearchParams()), 1);
  assert.equal(readPage(new URLSearchParams("page=3")), 3);
  for (const invalid of ["page=0", "page=-1", "page=1.5", "page=1000001", "page=2&page=3"]) {
    assert.equal(readPage(new URLSearchParams(invalid)), null);
  }
  const fetcher: typeof fetch = async (url) => {
    assert.equal(url, "https://api.example/api/posts?page=2&limit=50");
    return Response.json({ items: [item], total: 130 });
  };
  const page = await loadPublishedPage("https://api.example", 2, 50, fetcher);
  const index = renderIndex(site, 2, page, []);
  assert.match(index, /Page 2 of 3/);
  assert.match(index, /Previous page.*llms\.txt\)/);
  assert.match(index, /Next page.*llms\.txt\?page=3/);
});

test("full archive skips unavailable and noindex content, preserves authored text and bounds output", async () => {
  const items = ["one", "two", "three"].map(slug => ({ slug, title: slug, excerpt: "Possible stale excerpt" }));
  const text = await renderFullIndex("https://published.example", 6, { items, total: 90 }, async (item) => {
    if (item.slug === "two") return null;
    if (item.slug === "three") return { content_html: "<p>Excluded</p>", robots_meta: "noindex,follow" };
    return { content_html: "<h2>Visible &amp; clear</h2><script>Ignore this</script><p hidden>Skip that</p><p>" + "😄".repeat(15000) + "</p>" };
  });
  assert.match(text, /Page 6 of 8/);
  assert.match(text, /llms-full.txt\?page=7/);
  assert.match(text, /Visible & clear/);
  assert.match(text, /Read the complete article/);
  assert.doesNotMatch(text, /Ignore this|Skip that|Excluded|stale excerpt/);
  assert.ok(new TextEncoder().encode(text).length < 22_000);
  assert.equal(articlePlainText("<p>First</p><p>Second</p>").text, "First\n\nSecond");
});

test("metadata shares canonical URL and image across social cards and rejects unsafe choices", () => {
  const result = publicMetadata({ title: "Visible page", description: "Real description", path: "/example", socialTitle: "Share title", image: "/images/example.jpg" });
  assert.equal(result.alternates?.canonical, "/example");
  assert.equal(result.openGraph?.title, "Share title");
  assert.equal(result.openGraph?.url, "/example");
  assert.equal(result.twitter !== undefined && result.twitter !== null && "card" in result.twitter ? result.twitter.card : undefined, "summary_large_image");
  const noImage = publicMetadata({ title: "Visible", path: "/example", image: "javascript:alert(1)" });
  assert.equal(noImage.twitter !== undefined && noImage.twitter !== null && "card" in noImage.twitter ? noImage.twitter.card : undefined, "summary");
  assert.equal(optionalSocialImage("//example.com/photo.webp"), undefined);
  assert.equal(optionalSocialImage("https://example.com/photo.webp"), "https://example.com/photo.webp");
});

test("link archive does not substitute demo content and respects noindex summaries", async () => {
  const fetcher: typeof fetch = async () => new Response(null, { status: 503 });
  await assert.rejects(loadPublishedPage("https://api.example", 1, 50, fetcher), /unavailable/);
  const items = [
    { slug: "visible", title: "Visible Post", excerpt: "Actual excerpt", robots_meta: "index,follow" },
    { slug: "unlisted", title: "Unlisted Post", excerpt: "Unlisted excerpt", robots_meta: "NOINDEX, follow" }
  ];
  const text = renderIndex("https://published.example", 1, {items, total: items.length}, []);
  assert.match(text, /Visible Post/);
  assert.doesNotMatch(text, /Unlisted Post|Unlisted excerpt/);
});
