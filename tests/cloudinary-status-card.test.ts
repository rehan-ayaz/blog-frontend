import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cloudinaryConnectionStatus, type ConnectionState } from "../lib/cloudinary-connection-status";
const base:ConnectionState={tested:false,failed:false,dirty:false,saved:{configured:false,enabled:false,testedAt:null}};
test("connection card only shows green for a successful test or saved verified enabled configuration",()=>{
  assert.equal(cloudinaryConnectionStatus(base).label,"Not configured");
  assert.equal(cloudinaryConnectionStatus(base).tone,"neutral");
  assert.equal(cloudinaryConnectionStatus({...base,phase:"test"}).tone,"checking");
  assert.equal(cloudinaryConnectionStatus({...base,tested:true,dirty:true}).tone,"connected");
  assert.equal(cloudinaryConnectionStatus({...base,tested:true,dirty:true}).label,"Verified · unsaved");
  const connected={...base,saved:{configured:true,enabled:true,testedAt:"2026-12-27T00:00:00Z"}};
  assert.equal(cloudinaryConnectionStatus(connected).label,"Connected");
  assert.equal(cloudinaryConnectionStatus(connected).tone,"connected");
  assert.equal(cloudinaryConnectionStatus({...connected,failed:true}).tone,"error");
  assert.equal(cloudinaryConnectionStatus({...connected,dirty:true}).tone,"pending");
  assert.equal(cloudinaryConnectionStatus({...connected,saved:{...connected.saved,enabled:false}}).label,"Disabled");
  assert.equal(cloudinaryConnectionStatus({...connected,saved:{...connected.saved,testedAt:null}}).tone,"pending");
});
test("status card has a live region, green connected tone in both themes and small-screen layout",()=>{
  const css=readFileSync("components/admin/AdminCloudinarySettings.module.css","utf8"),page=readFileSync("components/admin/AdminCloudinarySettings.tsx","utf8");
  assert.match(page,/data-tone=\{connection\.tone\} role="status" aria-live="polite"/);
  assert.match(css,/\[data-tone="connected"\] \{ --status-color: #15803d/);
  assert.match(css,/:global\(\[data-theme="dark"\]\) \.card\[data-tone="connected"\] \{ --status-color: #6ee7b7/);
  assert.match(css,/flex-wrap: wrap/);
  assert.match(css,/@container \(max-width: 460px\)/);
});

