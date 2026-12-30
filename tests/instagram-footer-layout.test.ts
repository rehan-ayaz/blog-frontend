import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import postcss from "postcss";

const shell = readFileSync("components/public/PublicShell.tsx", "utf8");
const css = postcss.parse(readFileSync("public/css/style.css", "utf8"));
function style(selector: string, property: string, breakpoint?: string) {
  let value: string | undefined;
  css.walkRules(selector, rule => {
    if (breakpoint ? rule.parent?.type !== "atrule" || rule.parent.params !== breakpoint : rule.parent?.type !== "root") return;
    rule.walkDecls(property, decl => { value = decl.value; });
  });
  return value;
}
test("footer gallery preserves its centered profile overlay and responsive image row", () => {
  assert.match(shell, /className=\{`instagram-profile-action\$\{instagramItems\.length > 0 \? " instagram-profile-overlay" : ""\}`\}[\s\S]*?className="instagram-feed"/);
  assert.match(shell, /className="insta-item"/);
  assert.doesNotMatch(shell, /className="insta-item[^"]*col-/);
  assert.equal(style(".instagram-profile-action", "justify-content"), "center");
  assert.equal(style(".instagram-profile-overlay", "position"), "absolute");
  assert.equal(style(".instagram-profile-overlay", "align-items"), "center");
  assert.equal(style(".instagram-profile-overlay", "pointer-events"), "none");
  assert.equal(style(".instagram-profile-overlay > a", "pointer-events"), "auto");
  assert.equal(style(".instagram-feed", "width"), "100%");
  assert.equal(style(".instagram-feed", "display"), "flex");
  assert.equal(style(".instagram-feed", "flex-wrap"), "wrap");
  assert.equal(style(".instagram-feed .insta-item", "flex"), "1 1 calc((100% - 25px) / 6)");
  assert.equal(style(".instagram-feed .insta-item", "flex-basis", "(max-width: 991px)"), "calc((100% - 15px) / 4)");
  assert.equal(style(".instagram-feed .insta-item", "flex-basis", "(max-width: 575px)"), "calc((100% - 5px) / 2)");
  assert.equal(style(".instagram-feed .insta-item img", "width"), "100%");
  assert.equal(style(".instagram-feed .insta-item img", "object-fit"), "cover");
});