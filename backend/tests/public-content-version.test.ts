import assert from "node:assert/strict";
import { test } from "node:test";
import { publicContentCacheVersion } from "../src/cache/public-content-version.js";

test("local mode keeps the current namespace without attempting a publisher state read", async () => {
  let reads = 0;
  const version = await publicContentCacheVersion(7, async () => {
    reads++;
    return { rows: [{ revision: "113" }] };
  }, false);
  assert.equal(version, "7");
  assert.equal(reads, 0);
});

test("hosted route cache keys change when DB publication or existing cache revisions change", async () => {
  let revision = "0";
  const read = async (sql: string) => {
    assert.equal(sql, "SELECT revision::text FROM contentflow_jobs.publisher_state WHERE singleton");
    return { rows: [{ revision }] };
  };
  assert.equal(await publicContentCacheVersion(3, read, true), "3:pub0");
  revision = "9223372036854775806";
  const before = await publicContentCacheVersion(3, read, true);
  revision = "9223372036854775807";
  const after = await publicContentCacheVersion(3, read, true);
  assert.equal(after, "3:pub9223372036854775807");
  assert.notEqual(before, after);
  assert.notEqual(after, await publicContentCacheVersion(4, read, true));
});

test("hosted read failures, absent rows, and malformed revisions preserve the ordinary cache namespace", async () => {
  for (const code of ["42P01", "42501", "08006"]) {
    assert.equal(await publicContentCacheVersion(9, async () => {
      throw Object.assign(new Error("fixture database unavailable"), { code });
    }, true), "9");
  }
  assert.equal(await publicContentCacheVersion(9, async () => ({ rows: [] }), true), "9");
  for (const revision of [null, "-1", "2:bad-key", 42, "123456789012345678901234"]) {
    assert.equal(await publicContentCacheVersion(9, async () => ({ rows: [{ revision }] }), true), "9");
  }
});


test("overlapping publisher-state reads coalesce but the next read sees the new publication",async()=>{
 let reads=0,revision="1";
 const query=async()=>{reads++;return {rows:[{revision}]}};
 const concurrent=await Promise.all(Array.from({length:30},()=>publicContentCacheVersion(7,query,true)));
 assert.equal(reads,1);assert.ok(concurrent.every(r=>r==="7:pub1"));
 revision="2";assert.equal(await publicContentCacheVersion(7,query,true),"7:pub2");assert.equal(reads,2);
});
