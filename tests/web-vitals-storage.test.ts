import test from "node:test";
import assert from "node:assert/strict";
import { dirname, join, parse } from "node:path";
import { readdir } from "node:fs/promises";
import { checkVitalsSummary, parseSummary, readLatestVitalsSummary, writeVitalsSummary, getVitalsStoragePath } from "../app/api/vitals/storage";

const hour = 3_600_000;
const report = {
  windowStart: hour,
  windowMinutes: 60,
  samples: [
    { name: "LCP" as const, count: 15, mean: 4200 },
    { name: "CLS" as const, count: 12, mean: .04 }
  ]
};

test("persisted data is projected to aggregate fields and rejects malformed rows", () => {
  const fixture = { ...report, location: "/fixture", samples: report.samples.map((sample) => ({ ...sample, id: "fixture" })) };
  assert.deepEqual(parseSummary(fixture), report);
  assert.equal(parseSummary({ ...report, windowStart: hour + 1 }), null);
  assert.equal(parseSummary({ ...report, samples: [report.samples[0], report.samples[0]] }), null);
  assert.equal(parseSummary({ ...report, samples: [{ name: "LCP", count: 9, mean: 500 }] }), null);
});

test("active operational check distinguishes no data, stale data and degraded means", () => {
  assert.equal(checkVitalsSummary(null, 2 * hour).state, "no-samples");
  assert.equal(checkVitalsSummary(report, 5 * hour).state, "stale");
  assert.equal(checkVitalsSummary(report, 2 * hour).state, "degraded");
  assert.deepEqual(checkVitalsSummary(report, 2 * hour).exceeded, [report.samples[0]]);
  assert.equal(checkVitalsSummary({ ...report, samples: [report.samples[1]!] }, 2 * hour).state, "observed");
});

const directory = process.env.CONTENTFLOW_VITALS_TEST_D_DIR;
test("D: filesystem keeps fixed slots and validates durable, recent aggregates", { skip: !directory && "Set CONTENTFLOW_VITALS_TEST_D_DIR to a new empty D: fixture folder" }, async () => {
  assert.match(directory!, /^D:\\/i);
  await writeVitalsSummary(directory!, report);
  assert.deepEqual(await readLatestVitalsSummary(directory!, 2 * hour), report);
  const future = { ...report, windowStart: report.windowStart + 168 * hour };
  await writeVitalsSummary(directory!, future);
  assert.equal((await readdir(directory!)).length, 1);
  assert.equal(await readLatestVitalsSummary(directory!, 2 * hour), null);
  assert.deepEqual(await readLatestVitalsSummary(directory!, future.windowStart + hour), future);
});

test("optional vitals storage accepts portable absolute paths and rejects checkout/root paths", () => {
  assert.equal(getVitalsStoragePath(undefined), null);
  assert.throws(() => getVitalsStoragePath("relative/path"));
  assert.throws(() => getVitalsStoragePath(process.cwd()));
  assert.throws(() => getVitalsStoragePath(join(process.cwd(), "..hidden")));
  assert.throws(() => getVitalsStoragePath(parse(process.cwd()).root));
  const outside = join(dirname(process.cwd()), "vitals-fixture");
  assert.equal(getVitalsStoragePath(outside), join(outside, "contentflow-vitals-v1"));
});
