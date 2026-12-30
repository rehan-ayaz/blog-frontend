import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (name: string) => readFileSync(name, "utf8");
const editor = read("components/admin/AdminMonacoEditor.tsx");
const loader = read("components/admin/monacoLoader.ts");
const runtime = read("components/admin/monacoRuntime.ts");
const shell = read("components/admin/AdminShell.tsx");

test("editor hides overview cursor marks but retains scrollbars and validation", () => {
  assert.match(editor, /overviewRulerLanes: 0/);
  assert.match(editor, /hideCursorInOverviewRuler: true/);
  assert.match(editor, /vertical: "auto", horizontal: "auto"/);
  assert.match(editor, /renderValidationDecorations: "on"/);
});
test("all code fields share a cached, targeted preloader and defer hidden editor creation", () => {
  assert.match(loader, /runtimePromise \?\?= import\("\.\/monacoRuntime"\)/);
  for (const route of ["code-manager", "google-integrations", "newsletter", "pages", "post-editor", "seo"]) {
    assert.ok(loader.includes('/admin/' + route));
  }
  assert.match(shell, /preloadMonacoForRoute\(path\)/);
  assert.match(editor, /IntersectionObserver/);
  assert.match(editor, /rootMargin: "240px"/);
  assert.doesNotMatch(runtime, /import \* as monaco from "monaco-editor";/);
  for (const language of ["html", "css", "json", "typescript"]) {
    assert.ok(runtime.includes("languages/features/" + language + "/register.js"));
  }
});
test("first render is editable and upgrading restores user selection", () => {
  assert.match(editor, /!ready && <textarea ref=\{fallback\}/);
  assert.match(editor, /input\?\.value \?\? settings\.current\.value/);
  assert.match(editor, /selectionStart/);
  assert.match(editor, /setSelection\(/);
  assert.match(editor, /compositionend/);
});

