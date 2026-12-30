import assert from "node:assert/strict";
import test from "node:test";
import { readingLanguage, speechChunks, splitArticleIntroduction } from "../lib/article-reader-text";

test("after-introduction placement leaves balanced article HTML intact", () => {
  const intro = '<h2>Overview</h2><p>&nbsp;</p><p><a title="2 > 1">First</a> paragraph.</p>';
  const rest = "<div><p>Another paragraph</p></div><ul><li>Item</li></ul>";
  assert.deepEqual(splitArticleIntroduction(intro + rest), [intro, rest]);
  assert.equal(splitArticleIntroduction("<div><p>Nested only</p></div>"), null);
  assert.equal(splitArticleIntroduction('<figure><img src="/photo.png"></figure>'), null);
});

test("speech chunks retain a long English and Urdu article and preserve Unicode characters", () => {
  const text = "A useful English sentence. اردو میں ایک طویل جملہ۔ ".repeat(50) + "😀".repeat(200);
  const chunks = speechChunks(text);
  assert.ok(chunks.length > 10);
  assert.ok(chunks.every(({ start, end }) => end > start && end - start <= 220));
  assert.equal(chunks.map(({ start, end }) => text.slice(start, end)).join(""), text);
  assert.ok(chunks.every(({ end }) => !/[\uD800-\uDBFF]/.test(text[end - 1] ?? "")));
  assert.equal(readingLanguage("This is a short English article"), "en");
  assert.equal(readingLanguage("یہ اردو زبان میں پڑھنے کے لیے ایک مضمون ہے۔"), "ur");
  assert.equal(readingLanguage("Hello", "ur-PK"), "ur-PK");
});
