import assert from "node:assert/strict";
import { test } from "node:test";
import { toPostSlug, postSlugCandidate } from "../backend/src/post-slug";
import { isDatabaseMediaUrl, shouldServeMediaDirectly } from "../lib/database-media-url";
test("multilingual article titles generate safe nonempty stable slugs offline", () => {
  assert.equal(toPostSlug("Hello World!"), "hello-world");
  assert.equal(toPostSlug("Français déjà vu"), "francais-deja-vu");
  for (const title of ["پاکستان میں تعلیم", "اردو کہانی", "你好世界", "हिन्दी समाचार", "مرحبا بالعالم", "Привет мир", "日本語の記事", "👋🌍"]) {
    const slug = toPostSlug(title);
    assert.match(slug, /^[a-z0-9-]{2,255}$/);
    assert.equal(slug, toPostSlug(title));
  }
  assert.notEqual(toPostSlug("اردو کہانی"), toPostSlug("پاکستان میں تعلیم"));
  assert.equal(toPostSlug(""), "");
  assert.equal(postSlugCandidate("hello-world", 2), "hello-world-2");
  assert.equal(postSlugCandidate("a".repeat(255), 100).length, 255);
});
test("database media bypasses only the API media optimizer path", () => {
  const path = "/api/media/files/5a518fea-f527-440c-b0ad-9906fd03e9f0";
  assert.equal(isDatabaseMediaUrl(path), true);
  assert.equal(isDatabaseMediaUrl("https://example.com"+path), true);
  assert.equal(isDatabaseMediaUrl("/images/cover.webp"), false);
  assert.equal(isDatabaseMediaUrl("https://example.com/image.jpg"), false);
  assert.equal(isDatabaseMediaUrl("/api/media/private/file"), false);
});

test("external images stay visible without opening the optimizer to arbitrary hosts", () => {
  for (const url of ["https://example.test/photo.jpg", "http://localhost:4000/photo.jpg", "https://addiztech.com:8080/photo.jpg", "/api/media/files/abc"]) {
    assert.equal(shouldServeMediaDirectly(url), true);
  }
  for (const url of ["/images/cover.jpg", "https://addiztech.com/cover.jpg", "https://res.cloudinary.com/site/image/upload/cover.png"]) {
    assert.equal(shouldServeMediaDirectly(url), false);
  }
});
