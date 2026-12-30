import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const panel=readFileSync("components/admin/AutomatedTestingPanel.tsx","utf8");
const perf=readFileSync("components/admin/PerformancePanel.tsx","utf8");
const css=readFileSync("components/admin/AutomatedTestingPanel.module.css","utf8");

test("QA layout bounds grids and keeps nested panel headers and tables aligned",()=>{
  assert.match(css,/grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(css,/container-name:\s*qa-dashboard/);
  assert.match(css,/\.panel > :global\(\.cf-panel-header\)\s*\{\s*padding:\s*0/);
  assert.match(css,/\.table\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(css,/summary::after\s*\{[^}]*grid-column:\s*2/);
  assert.match(perf,/styles\.cacheGrid/);
  assert.match(perf,/styles\.metricGrid/);
  assert.match(perf,/styles\.vitalsGrid/);
});

test("QA loading follows accepted run id and real step results, not selected history",()=>{
  assert.match(panel,/setTracked\(\{id:r\.id,suite:id,startedAt:Date\.now\(\)\}\)/);
  assert.match(panel,/waitingForRun=!!tracked&&\(!trackedReport\|\|trackedReport\.status==="running"\)/);
  assert.match(panel,/RunProgress run=\{activeRun\}/);
  assert.match(panel,/aria-valuenow=\{total\?completed:undefined\}/);
  assert.match(panel,/completed\/total\*100/);
  assert.match(panel,/trackedReport\.status!=="running"\)\{setTracked\(null\)/);
  assert.match(css,/@keyframes qa-spin/);
  assert.match(css,/@keyframes qa-slide/);
  assert.match(css,/prefers-reduced-motion: reduce/);
});
