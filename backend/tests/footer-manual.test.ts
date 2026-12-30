import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { facebookPageHref, facebookTimelineUrl, footerConfigSchema, manualInstagramItems } from "../src/site-config.js";

test("manual Instagram settings preserve actual images, links and the configurable profile button while stripping retired options", () => {
  const real = { imageUrl:"/api/media/files/123", alt:"Example image", href:"https://www.instagram.com/p/Example123/" };
  const legacy = { imageUrl:"/images/insta/insta-1.jpg", alt:"Demo", href:"" };
  const result = footerConfigSchema.parse({ show_instagram:true, instagram_label:"Our photos", instagram_url:"https://www.instagram.com/example/", instagram_items:[real,legacy], instagram_count:4, instagram_post_links:[{href:"https://instagram.com/p/Example123/",label:"Old"}] });
  assert.equal(result.instagram_label,"Our photos");
  assert.equal(result.instagram_url,"https://www.instagram.com/example/");
  assert.deepEqual(manualInstagramItems(result.instagram_items),[real]);
  assert.equal("instagram_count" in result,false);
  assert.equal("instagram_post_links" in result,false);
  assert.deepEqual(manualInstagramItems([null,{imageUrl:"javascript:bad",alt:"",href:""},real]),[real]);
  assert.deepEqual(manualInstagramItems(undefined),[]);
  assert.equal(footerConfigSchema.safeParse({instagram_items:Array(13).fill(real)}).success,false);
});

test("Facebook settings and official capped timeline remain intact", () => {
  assert.equal(footerConfigSchema.parse({ show_instagram:false }).show_facebook,false);
  assert.equal(footerConfigSchema.safeParse({ show_facebook:true }).success,false);
  assert.equal(footerConfigSchema.parse({show_facebook:true,facebook_page_url:"https://m.facebook.com/example/?ref=share"}).facebook_page_url,"https://www.facebook.com/example");
  assert.equal(facebookPageHref("https://www.facebook.com.evil.example/example"),undefined);
  assert.equal(new URL(facebookTimelineUrl("https://facebook.com/example",600)!).searchParams.get("width"),"500");
});

test("manual footer has no Instagram automation cron or retired backend routes", () => {
  const app=readFileSync(new URL("../src/app.ts",import.meta.url),"utf8");
  assert.ok(!app.includes("register(footerInstagramRoutes)"));
});
