import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { homepageSchema, readHomepageConfig } from "../backend/src/homepage";

test("existing homepage settings retain the Blog grid with eight posts per page", () => {
  const result = readHomepageConfig({ homepage: { latest: { layout: "list", limit: 12 }, seo: { title: "Existing title" } } });
  assert.deepEqual(result.blogArchive, { layout: "grid", limit: 8 });
  assert.deepEqual([result.latest.layout, result.latest.limit, result.seo.title], ["list", 12, "Existing title"]);
});

test("validated Blog archive settings persist independently and reject invalid values", () => {
  const result = homepageSchema.parse({ blogArchive: { layout: "list", limit: 21 }, latest: { layout: "grid", limit: 10 } });
  assert.deepEqual(readHomepageConfig({ homepage: result }).blogArchive, { layout: "list", limit: 21 });
  assert.deepEqual([result.latest.layout, result.latest.limit], ["grid", 10]);
  for (const layout of ["invalid", "", null]) assert.equal(homepageSchema.safeParse({ blogArchive: { layout, limit: 8 } }).success, false);
  for (const limit of [0, -1, 51, 2.5, "8"]) assert.equal(homepageSchema.safeParse({ blogArchive: { layout: "grid", limit } }).success, false);
  for (const limit of [1, 50]) assert.equal(homepageSchema.safeParse({ blogArchive: { layout: "list", limit } }).success, true);
});

test("Blog view and admin controls share the persisted archive settings", () => {
  const admin = readFileSync("app/admin/(dashboard)/homepage/page.tsx", "utf8");
  const publicPage = readFileSync("app/(public)/blog/page.tsx", "utf8");
  assert.match(admin, /update\("blogArchive", \{ layout:/);
  assert.match(admin, /update\("blogArchive", \{ limit:/);
  assert.match(publicPage, /readHomepageConfig\(await getPublicSettings\(\)\)/);
  assert.match(publicPage, /getPublishedPosts\(\{ page, limit, category, search \}\)/);
  assert.match(publicPage, /useGridLayout \?/);
  assert.match(publicPage, /post post-list clearfix/);
  assert.match(publicPage, /post post-grid/);
  assert.match(publicPage, /Math\.ceil\(total \/ limit\)/);
  assert.match(publicPage, /q\.set\("category", category\)/);
  assert.match(publicPage, /q\.set\("search", search\)/);
});