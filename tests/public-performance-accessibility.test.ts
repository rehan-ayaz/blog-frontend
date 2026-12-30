import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");

test("public overlay controls retain keyboard focus, closed panels are inert and skip navigation is available", () => {
  const shell = read("components/public/PublicShell.tsx");
  assert.match(shell, /href="#main-content">Skip to main content/);
  assert.match(shell, /aria-controls="cf-public-search"/);
  assert.match(shell, /aria-controls="cf-public-menu"/);
  assert.match(shell, /inert=\{!searchOpen\}/);
  assert.match(shell, /inert=\{!canvasOpen\}/);
  assert.match(shell, /aria-label="Submit search"/);
  assert.match(shell, /event\.key !== "Tab"/);
  assert.match(shell, /event\.key === "Escape"/);
  assert.match(shell, /searchTriggerRef\.current\?\.focus/);
  assert.match(shell, /canvasTriggerRef\.current\?\.focus/);
  assert.doesNotMatch(shell, /setStickyDown/);
});

test("public tabs, comments and custom form controls expose labels and keyboard states", () => {
  const controls = read("components/public/InteractiveControls.tsx");
  assert.match(controls, /role="tab"/);
  assert.match(controls, /aria-selected=\{tab === "popular"\}/);
  assert.match(controls, /role="tabpanel"/);
  assert.match(controls, /ArrowLeft/);
  assert.match(controls, /aria-label="Your comment"/);
  assert.match(controls, /autoComplete="email"/);
  const form = read("components/public/FormRenderer.tsx");
  assert.match(form, /aria-describedby/);
  assert.match(form, /aria-invalid/);
  assert.match(form, /radiogroup/);
  assert.match(form, /id=\{errorId\} role="alert"/);
});

test("secondary post images are lazy and the home hero retains priority", () => {
  const home = read("app/(public)/page.tsx");
  assert.match(home, /src=\{featured.featured_image\}[\s\S]*?priority/);
  assert.match(home, /src=\{lead.featured_image\}[\s\S]*?loading="lazy"[\s\S]*?decoding="async"/);
  assert.match(read("app/(public)/blog/[slug]/page.tsx"), /src=\{item.featured_image\}[\s\S]*?loading="lazy"[\s\S]*?decoding="async"/);
});
