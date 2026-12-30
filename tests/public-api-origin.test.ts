import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { publicBrowserApiOrigin, publicConnectSourceDirective } from "../lib/public-api-origin";

test("local public requests use the configured Next API proxy, deployed origins are unchanged", () => {
  const origin = "http://127.0.0.1:4001";
  for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
    assert.equal(publicBrowserApiOrigin(origin, true, host), "");
  }
  assert.equal(publicBrowserApiOrigin(origin, false, "localhost"), "");
  assert.equal(publicBrowserApiOrigin("https://api.example", false, "site.example"), "https://api.example");
  assert.equal(publicBrowserApiOrigin("https://api.example", true, "preview.example"), "https://api.example");
});

test("only a configured loopback HTTP origin is added to development CSP", () => {
  const original = "connect-src 'self' http://localhost:4000 http://127.0.0.1:4000 https:";
  assert.equal(publicConnectSourceDirective("http://127.0.0.1:4001", true), original + " http://127.0.0.1:4001");
  assert.equal(publicConnectSourceDirective("http://127.0.0.1:4001", false), "connect-src 'self' https:");
  for (const origin of ["http://example.com:4001", "http://localhost:4001/path", "http://user@localhost:4001", "http://localhost:4001/?x=1", "http://localhost:4001; script-src *"]) {
    assert.equal(publicConnectSourceDirective(origin, true), original);
  }
});

test("article reader, contents and FAQ have distinct post-scoped React keys", () => {
  const source = readFileSync("app/(public)/blog/[slug]/page.tsx", "utf8");
  assert.match(source, /ArticleReader key=\{\`reader:\$\{post\.slug\}\`\}/);
  assert.match(source, /<details key=\{\`toc:\$\{post\.slug\}\`\}/);
  assert.match(source, /<PostFaq key=\{\`faq:\$\{post\.slug\}\`\}/);
});
