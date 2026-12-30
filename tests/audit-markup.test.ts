import assert from "node:assert/strict";
import test from "node:test";
import { parseFragment } from "parse5";
import { escapeHtml, safeMediaUrl, normalizeStyleContent, serializeStyleContent } from "../lib/safe-markup";
import { customHeadTags } from "../lib/custom-head";

test("declarative custom metadata preserves decoded values and renders no hidden body wrapper", () => {
  assert.deepEqual(customHeadTags('<meta name="description" content="A &amp; B"><link rel="icon" href="/favicon.png" sizes="32x32">'), [
    { tag: "meta", attributes: { name: "description", content: "A & B" } },
    { tag: "link", attributes: { rel: "icon", href: "/favicon.png", sizes: "32x32" } }
  ]);
  assert.deepEqual(customHeadTags('<script>alert(1)</script><div>ignored</div>'), []);
});

test("editor media metadata remains text instead of HTML or attribute injection", () => {
  assert.equal(escapeHtml('<img onerror="run()"> & caption'), '&lt;img onerror=&quot;run()&quot;&gt; &amp; caption');
  assert.equal(safeMediaUrl('https://example.test/image.png?x=" onerror="run()'), 'https://example.test/image.png?x=&quot; onerror=&quot;run()');
  assert.equal(safeMediaUrl("javascript:alert(1)"), "");
  assert.equal(safeMediaUrl("/api/media/1"), "/api/media/1");
});

test("SSR custom CSS cannot terminate its style element, and valid CSS is retained", () => {
  const valid = "body { color: rgb(10,20,30); }";
  assert.equal(serializeStyleContent(valid), valid);
  assert.equal(normalizeStyleContent(`<style>${valid}</style>`), valid);
  for (const css of ['</style><script>alert(1)</script>', '</st</styleyle><img src=x onerror=run()>']) {
    const parsed = parseFragment(`<style>${serializeStyleContent(css)}</style>`);
    assert.equal(parsed.childNodes.length, 1);
    assert.equal(parsed.childNodes[0]!.nodeName, "style");
  }
});
