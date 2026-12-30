import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path:string) => readFileSync(new URL("../"+path,import.meta.url),"utf8");

test("manual footer has no connected Instagram controls", () => {
  const page=read("app/admin/(dashboard)/footer/page.tsx");
  const shell=read("components/public/PublicShell.tsx");
  assert.match(page,/Manual Instagram images/);
  assert.match(page,/Button label/);
  assert.match(page,/Destination URL/);
  assert.doesNotMatch(page,/AdminFooterInstagramConnection|Visible posts|instagram_post_links|Add post link/);
  assert.ok(shell.includes("manualInstagramItems(footer.instagram_items)"));
  assert.doesNotMatch(shell,/instagramPostLinks|btn-instagram/);
});

test("Privacy Choices is no longer in footer, and remains available in menu and privacy page", () => {
  const shell=read("components/public/PublicShell.tsx");
  const footer=shell.slice(shell.indexOf("<footer>"),shell.indexOf("</footer>"));
  assert.ok(footer.length>0);
  assert.doesNotMatch(footer,/GooglePrivacyChoices/);
  assert.match(shell,/canvasOpen && <GooglePrivacyChoices/);
  assert.match(shell,/!header.show_menu_button && <GooglePrivacyChoices/);
  assert.match(read("app/(public)/[slug]/page.tsx"),/slug === "privacy-policy" && <GooglePrivacyChoices/);
  assert.ok(read("components/public/GoogleWebsite.tsx").includes("site.openPreferences()"));
});
