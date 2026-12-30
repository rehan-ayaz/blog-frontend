import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("Facebook feed is permanently expanded, responsive and uses the existing button style", () => {
  const timeline = readFileSync("components/public/FacebookTimeline.tsx","utf8");
  assert.doesNotMatch(timeline,/<details|<summary|Load Facebook posts|onToggle/);
  assert.match(timeline,/new ResizeObserver\(schedule\)/);
  assert.match(timeline,/Math\.min\(500, Math\.floor\(panel\.clientWidth\)\)/);
  assert.match(timeline,/facebookPageHref\(pageUrl\)/);
  assert.match(timeline,/width=\{width\}/);
  assert.match(timeline,/className="btn btn-default mt-3"/);
  assert.match(timeline,/loading="lazy" referrerPolicy="no-referrer"/);
  assert.match(readFileSync("components/public/PublicShell.tsx","utf8"),/footer\.visible && footer\.show_facebook/);
});