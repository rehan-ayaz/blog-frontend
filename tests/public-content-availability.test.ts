import assert from "node:assert/strict";
import test from "node:test";
import { getPublishedPosts, getPostBySlug, getCategories, PublicContentUnavailableError } from "../lib/api";

test("an unavailable content API never returns demo posts, categories, or false missing articles", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () => { throw new TypeError("connection refused"); });
  await assert.rejects(getPublishedPosts(), PublicContentUnavailableError);
  await assert.rejects(getPublishedPosts({ ids: [1, 2] }), PublicContentUnavailableError);
  await assert.rejects(getPostBySlug("5-easy-ways-you-can-turn-future-into-success"), PublicContentUnavailableError);
  await assert.rejects(getCategories(), PublicContentUnavailableError);
  mock.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  await assert.rejects(getPublishedPosts({ category: "news" }), PublicContentUnavailableError);
  await assert.rejects(getPostBySlug("real-article"), PublicContentUnavailableError);
  await assert.rejects(getCategories(), PublicContentUnavailableError);
  mock.mock.mockImplementation(async () => Response.json({ error: "bad format" }));
  await assert.rejects(getPublishedPosts(), PublicContentUnavailableError);
  await assert.rejects(getPostBySlug("real-article"), PublicContentUnavailableError);
  await assert.rejects(getCategories(), PublicContentUnavailableError);
});

test("confirmed empty data and 404 responses stay valid; a recovered API returns its real content", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  assert.equal(await getPostBySlug("unpublished"), null);
  await assert.rejects(getPublishedPosts(), PublicContentUnavailableError);
  mock.mock.mockImplementation(async () => Response.json({ items: [], total: 0 }));
  assert.deepEqual(await getPublishedPosts(), { items: [], total: 0 });
  assert.deepEqual(await getCategories(), []);
  const post = { id: 42, title: "Real published article", slug: "real-article" };
  mock.mock.mockImplementation(async (input: URL | RequestInfo) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith("/api/categories")) return Response.json({ items: [{ id: 7, name: "Real news", slug: "news" }] });
    if (url.includes("/api/posts/")) return Response.json({ post, comments: [], tags: [], related: [] });
    return Response.json({ items: [post], total: 1 });
  });
  assert.deepEqual(await getPublishedPosts(), { items: [post], total: 1 });
  assert.deepEqual((await getPostBySlug("real-article"))?.post, post);
  assert.deepEqual(await getCategories(), [{ id: 7, name: "Real news", slug: "news" }]);
});
