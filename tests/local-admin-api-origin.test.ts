import assert from "node:assert/strict";
import test from "node:test";
import { localAdminApiOrigin, localProxyLimit } from "../lib/local-admin-api-origin";

test("development proxy limits isolate imports from search and reset after a minute", () => {
  for (let n = 0; n < 10; n++) assert.equal(localProxyLimit("import", 1000), undefined);
  const limited = localProxyLimit("import", 2000);
  assert.equal(limited?.status, 429);
  assert.equal(limited?.headers.get("Retry-After"), "59");
  assert.equal(localProxyLimit("search", 2000), undefined);
  assert.equal(localProxyLimit("import", 61000), undefined);
});

test("development admin proxies use the configured loopback port", () => {
  assert.equal(localAdminApiOrigin("http://127.0.0.1:4000"), "http://127.0.0.1:4000");
  assert.equal(localAdminApiOrigin("http://localhost:4001"), "http://localhost:4001");
  assert.equal(localAdminApiOrigin("http://[::1]:4000"), "http://[::1]:4000");
  for (const invalid of ["https://example.com", "http://example.com:4000", "http://127.0.0.1:4000/api", "http://user:pass@localhost:4000", "http://localhost:4000/?x=y"]) {
    assert.throws(() => localAdminApiOrigin(invalid));
  }
});
