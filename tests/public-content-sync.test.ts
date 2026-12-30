import assert from "node:assert/strict";
import test from "node:test";
import { fetchPostSnapshot } from "../lib/public-content-sync.js";

test("browser snapshot reuses matching content and rejects a revision race", async () => {
  const snapshot = { revision: "previous", manifestEtag: '"previous"', postsEtag: '"hash"',
    payload: { items: [1] }, checkedAt: 100 };
  const signal = new AbortController().signal;
  let n = 0;
  const fakeFetch: typeof fetch = async (_url, options) => {
    assert.equal(options?.cache, "no-store");
    if (n++ === 0) {
      assert.equal(new Headers(options?.headers).get("If-None-Match"), '"previous"');
      return new Response(JSON.stringify({ revision: "updated" }), { headers: { ETag: '"new"' } });
    }
    assert.equal(new Headers(options?.headers).get("If-None-Match"), '"hash"');
    return new Response(null, { status: 304, headers: { "X-Content-Revision": "updated" } });
  };
  assert.deepEqual(await fetchPostSnapshot("http://127.0.0.1:1", snapshot, signal, fakeFetch, 200), {
    ...snapshot, revision: "updated", manifestEtag: '"new"', checkedAt: 200
  });
  n = 0;
  const racingFetch: typeof fetch = async () => n++ === 0
    ? new Response(JSON.stringify({ revision: "newer" }))
    : new Response(JSON.stringify({ items: [2] }), { headers: { "X-Content-Revision": "older" } });
  assert.equal(await fetchPostSnapshot("http://127.0.0.1:1", snapshot, signal, racingFetch), null);
  const notModified: typeof fetch = async () => new Response(null, { status: 304 });
  assert.equal(await fetchPostSnapshot("http://127.0.0.1:1", snapshot, signal, notModified), null);
});

test("revision checks request one post and retain only sync metadata", async () => {
  let calls = 0;
  const fake: typeof fetch = async url => {
    if (calls++ === 0) return new Response(JSON.stringify({ revision: "new" }));
    assert.equal(url, "https://example.test/api/posts?limit=1");
    return new Response(JSON.stringify({ items: [{ id: 1, content: "unused content" }] }), { headers: { "X-Content-Revision": "new" } });
  };
  const result = await fetchPostSnapshot("https://example.test", null, new AbortController().signal, fake);
  assert.equal(result?.revision, "new");
  assert.deepEqual(result?.payload, { items: [] });
});
