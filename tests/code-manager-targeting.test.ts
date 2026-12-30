import assert from "node:assert/strict";
import test from "node:test";
import { extractDeclarativeHeadTags, matchesCodeTarget } from "../lib/code-manager";

test("matchesCodeTarget respects scope, content types, slugs, and exclude priority", () => {
  assert.equal(matchesCodeTarget("/admin/posts", false, "entire_site", {}), false);
  assert.equal(matchesCodeTarget("/", false, "public_only", {}), true);
  assert.equal(
    matchesCodeTarget("/contact", false, "selected_pages", { pageSlugs: ["contact"] }),
    true
  );
  assert.equal(
    matchesCodeTarget("/about", false, "selected_pages", { pageSlugs: ["contact"] }),
    false
  );
  // Exclude rule must always win over include rule / contentTypes
  assert.equal(
    matchesCodeTarget("/contact", false, "selected_pages", {
      contentTypes: ["static_page"],
      excludePaths: ["/contact"]
    }),
    false
  );
  assert.equal(
    matchesCodeTarget("/blog/my-post", false, "selected_pages", {
      contentTypes: ["blog_post"],
      postSlugs: ["deleted-post"]
    }),
    true
  );
  assert.equal(
    matchesCodeTarget("/category/inspiration", false, "selected_pages", {
      categorySlugs: ["inspiration"]
    }),
    true
  );
});

test("extractDeclarativeHeadTags parses meta verification and link tags safely", () => {
  const { metas, links } = extractDeclarativeHeadTags(
    `<meta name="google-site-verification" content="abc123" /><link rel="preconnect" href="https://fonts.googleapis.com" />`
  );
  assert.equal(metas.length, 1);
  assert.equal(metas[0]?.name, "google-site-verification");
  assert.equal(metas[0]?.content, "abc123");
  assert.equal(links.length, 1);
  assert.equal(links[0]?.rel, "preconnect");
});
