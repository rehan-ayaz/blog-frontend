import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("single post sidebar remains sticky without clipping or a nested scrollbar", () => {
  const base = "app/(public)/blog/[slug]/";
  const css = readFileSync(base + "single-post-layout.module.css", "utf8");
  const sidebar = css.match(/\.stickySidebar\s*\{([^}]+)\}/)?.[1] ?? "";
  assert.match(sidebar, /position:\s*sticky/);
  assert.match(sidebar, /overflow:\s*visible/);
  assert.match(sidebar, /100dvh - var\(--sidebar-block-size/);
  assert.doesNotMatch(sidebar, /max-block-size|overflow-y:\s*(auto|scroll|hidden)/);
  const column = css.match(/\.sidebarColumn\s*\{([^}]+)\}/)?.[1] ?? "";
  assert.doesNotMatch(column, /contain:\s*size/);
  const component = readFileSync(base + "StickyPostSidebar.tsx", "utf8");
  assert.match(component, /ResizeObserver/);
  assert.match(component, /--sidebar-block-size/);
  const page = readFileSync(base + "page.tsx", "utf8");
  assert.match(page, /<StickyPostSidebar>\s*<PublicSidebar[^>]+\/>\s*<\/StickyPostSidebar>/);
});
