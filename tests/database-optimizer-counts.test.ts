import assert from "node:assert/strict";
import test from "node:test";
import { optimizerActionCount, optimizerCount, optimizerOverviewCount } from "../app/admin/(dashboard)/database-optimizer/optimizer-counts";

test("new cleanup actions are unavailable when an older response omits their count", () => {
  assert.equal(optimizerActionCount({ revisions: 2 }, "archivedAuditLogs"), undefined);
  assert.equal(optimizerActionCount(undefined, "archivedAuditLogs"), undefined);
  assert.equal(optimizerActionCount({ archivedAuditLogs: 0 }, "archivedAuditLogs"), 0);
  assert.equal(optimizerActionCount({ archivedAuditLogs: 12 }, "archivedAuditLogs"), 12);
});

test("unknown or malformed counts cannot authorize cleanup", () => {
  for (const n of [NaN, Infinity, -1, 1.5]) {
    assert.equal(optimizerCount({ archivedAuditLogs: n }, "archivedAuditLogs"), undefined);
  }
  assert.equal(optimizerActionCount({ cleanAll: 5 }, "cleanAll"), undefined);
  assert.equal(optimizerActionCount({ cleanAll: 5, allTransients: 6 }, "cleanAll"), undefined);
  assert.equal(optimizerActionCount({ cleanAll: 5, allTransients: 2 }, "cleanAll"), 5);
});

test("overview includes all distinct available maintenance items and excludes duplicated counts", () => {
  const counts = { revisions: 2, autoDrafts: 3, trashedPosts: 4, spamComments: 5,
    trashedComments: 6, archivedAuditLogs: 7, allTransients: 8, expiredTransients: 3,
    optimizeTables: 66, cleanAll: 28, orphanedPostMeta: 0, trackbacks: 0 };
  assert.equal(optimizerOverviewCount(counts), 101);
  assert.equal(optimizerActionCount(counts, "cleanAll"), 28);
  assert.equal(optimizerOverviewCount({ ...counts, archivedAuditLogs: undefined }), undefined);
  assert.equal(optimizerOverviewCount(counts, true), undefined);
  assert.equal(optimizerOverviewCount({ revisions: 0, autoDrafts: 0, trashedPosts: 0,
    spamComments: 0, trashedComments: 0, archivedAuditLogs: 0, allTransients: 0,
    optimizeTables: 66 }), 66);
});
