import assert from "node:assert/strict";
import test from "node:test";
import { isSelfCanonical } from "../backend/src/seo-url-policy";
import { analyzeSeo } from "../backend/src/seo-analysis";

test("loopback aliases are equivalent only for the same configured local protocol, port and path", () => {
  const site = "http://127.0.0.1:3000", target = new URL("/blog/test", site);
  for (const canonical of ["", "/blog/test", "http://localhost:3000/blog/test", "http://[::1]:3000/blog/test/"]) assert.ok(isSelfCanonical(canonical, target, site), canonical);
  for (const canonical of ["https://localhost:3000/blog/test","http://localhost:3001/blog/test","http://localhost:3000/blog/other","http://localhost:3000/blog/test?q=1","http://localhost:3000/blog/test#fragment","https://other.example/blog/test","http://user@localhost:3000/blog/test"]) assert.ok(!isSelfCanonical(canonical, target, site), canonical);
  assert.equal(isSelfCanonical("http://127.0.0.1:3000/blog/test", new URL("http://localhost:3000/blog/test"), "https://public.example"), false);
  assert.equal(isSelfCanonical("https://www.public.example/blog/test", new URL("https://public.example/blog/test"), "https://public.example"), false);
  assert.equal(isSelfCanonical("/blog/test", new URL("https://public.example/blog/test"), "https://public.example"), true);
});

test("local self-canonical retains score and sitemap eligibility, real alternate remains N/A", () => {
  const row = { kind: "post" as const, title: "Test article title", slug: "test", contentHtml: "<p>Article body.</p>", status: "published" };
  const self = analyzeSeo({...row, canonicalUrl:"http://127.0.0.1:3000/blog/test", sitemapListed:true});
  assert.notEqual(self.score, null);
  assert.equal(self.checks.find(c=>c.id==="canonical")?.status, "pass");
  assert.equal(self.checks.find(c=>c.id==="sitemap")?.status, "pass");
  assert.equal(analyzeSeo({...row,canonicalUrl:"http://localhost:3001/blog/test"}).score,null);
  assert.equal(analyzeSeo({...row,robotsMeta:"noindex,follow"}).score,null);
  assert.equal(analyzeSeo({...row,status:"draft",sitemapListed:false}).checks.find(c=>c.id==="sitemap")?.status,"na");
});
