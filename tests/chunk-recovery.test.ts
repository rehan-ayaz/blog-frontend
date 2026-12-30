import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { canAutoReloadChunk, isChunkLoadError, reserveChunkReload } from "../lib/chunk-recovery";

test("detects deployed JavaScript/CSS chunk failures without misclassifying API or database errors", () => {
  assert.equal(isChunkLoadError(new Error("Loading chunk 2344 failed. (error: https://example.test/_next/static/chunks/2344.js)")), true);
  assert.equal(isChunkLoadError({name:"ChunkLoadError",message:""}), true);
  assert.equal(isChunkLoadError(new Error("Loading CSS chunk 2 failed.")), true);
  assert.equal(isChunkLoadError(new Error("Failed to fetch dynamically imported module: https://example.test/module.js")), true);
  assert.equal(isChunkLoadError(new Error("Failed to fetch")), false);
  assert.equal(isChunkLoadError(new Error("Could not load database maintenance counts.")), false);
  assert.equal(isChunkLoadError(null), false);
});

test("automatic reload is limited to read-only lists and never an editor, form or settings", () => {
  for (const path of ["/", "/admin", "/admin/pages", "/admin/posts"]) assert.equal(canAutoReloadChunk(path,""),true);
  for (const path of ["/admin/post-editor", "/admin/pages/7", "/admin/forms", "/admin/setting", "/contact", "/forms/example", "/blog/example"]) assert.equal(canAutoReloadChunk(path,""),false);
  assert.equal(canAutoReloadChunk("/admin/posts","?status=all"),true);
  assert.equal(canAutoReloadChunk("/admin/posts","?status=all&edit=7"),false);
  assert.equal(canAutoReloadChunk("/admin/posts","?id=7"),false);
});

test("automatic retry uses one shared tab budget and no retry when storage fails", () => {
  const map = new Map<string,string>();
  const storage = { getItem:(key:string)=>map.get(key) ?? null, setItem:(key:string,value:string)=>{map.set(key,value);} };
  assert.equal(reserveChunkReload(storage,10_000),true);
  assert.equal(reserveChunkReload(storage,10_001),false);
  assert.equal(reserveChunkReload(storage,129_999),false);
  assert.equal(reserveChunkReload(storage,130_000),true);
  assert.equal(reserveChunkReload({getItem(){throw Error("blocked")},setItem(){}},10_000),false);
  assert.equal(reserveChunkReload({getItem(){return null},setItem(){}},10_000),false);
});

test("all route error boundaries offer current-file reload and leave ordinary reset behavior intact", () => {
  for (const path of ["app/error.tsx","app/global-error.tsx","app/(public)/error.tsx"]) {
    const text = readFileSync(path,"utf8");
    assert.match(text,/useChunkRecovery\(error\)/);
    assert.match(text,/window\.location\.reload\(\)/);
  }
  assert.match(readFileSync("app/error.tsx","utf8"),/chunkError \? window\.location\.reload\(\) : reset\(\)/);
});