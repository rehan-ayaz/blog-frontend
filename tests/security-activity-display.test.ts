import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { displaySecurityActivity, hasSecurityLocation, securityActivityCell } from "../app/admin/(dashboard)/security/activity-display";

test("administrator audit evidence is displayed and searchable without full device identifier", () => {
  const raw = {
    deviceType:"Desktop / Laptop", operatingSystem:"Windows", browser:"Chrome", browserVersion:"132.0.1",
    city:"Karachi", region:"Sindh", country:"PK", locationSource:"Recorded IP location (approximate)",
    ipScope:"public", deviceId:"abcdef1234567890abcdef1234567890", status:"failed", riskReason:"invalid credentials", sessionId:19
  };
  const display = displaySecurityActivity(raw, true)!;
  assert.equal(display.deviceType,raw.deviceType);
  assert.equal(display.browser,"Chrome 132.0.1");
  assert.equal(display.operatingSystem,"Windows");
  assert.equal(display.location,"Karachi, Sindh, PK");
  assert.equal(display.locationSource,raw.locationSource);
  assert.equal(display.status,"Failed");
  assert.equal(display.statusTone,"inactive");
  assert.equal(display.sessionId,"19");
  assert.equal(display.deviceId,"abcdef12…");
  assert.ok(display.search.includes("Chrome 132.0.1"));
  assert.ok(display.search.includes("Karachi"));
  assert.ok(!JSON.stringify(display).includes(raw.deviceId));
  assert.equal(displaySecurityActivity(raw, false), null);
});

test("old, private and invalid audit evidence does not invent location, identity or status", () => {
  const old = displaySecurityActivity({}, true)!;
  for (const key of ["deviceType","browser","operatingSystem","location","deviceId","sessionId","status"] as const)
    assert.equal(old[key], "Not available");
  assert.equal(old.statusTone,"");
  const local = displaySecurityActivity({ipScope:"private", city:"Example", locationSource:"Not trustworthy",
    status:"success", deviceId:"123456", browserVersion:"unknown", riskReason:"\u0000bad", sessionId:1.2},true)!;
  assert.equal(local.location,"Not available");
  assert.equal(local.locationSource,"");
  assert.equal(local.ipScope,"Private / local IP");
  assert.equal(local.status,"Success");
  assert.equal(local.statusTone,"active");
  assert.equal(local.deviceId,"Not available");
  assert.equal(local.browser,"Not available");
  assert.equal(local.riskReason,"");
  assert.equal(local.sessionId,"Not available");
  assert.equal(displaySecurityActivity(null,false),null);
});

test("security page uses the existing table, bulk toolbar, selection and search surface", () => {
  const page = readFileSync("app/admin/(dashboard)/security/page.tsx", "utf8");
  assert.match(page,/className="cf-workspace"/);
  assert.match(page,/<AdminTable[^\n]+label="Audit log"/);
  assert.match(page, /toolbar=\{audit\.data\?\.canManage\?bulkToolbar:undefined\}/);
  assert.match(page,/onFiltersChanged=\{clearSelection\}/);
  assert.match(page,/title: "IP Address"/);
  assert.match(page,/title: "Action"/);
  assert.match(page,/cf-cell-meta/);
  assert.match(page,/security_search/);
  assert.match(page,/canManage=\{canManage\}/);
});


test("device fields are direct columns and location only appears with real evidence", () => {
  const real = displaySecurityActivity({deviceType:"Mobile", browser:"Chrome", browserVersion:"159.0.0.0", operatingSystem:"Android", ipScope:"public", city:"Karachi", country:"PK"}, true);
  const local = displaySecurityActivity({ipScope:"private", city:"Karachi"}, true);
  assert.equal(hasSecurityLocation(real), true);
  assert.equal(hasSecurityLocation(local), false);
  assert.equal(hasSecurityLocation(displaySecurityActivity({}, true)), false);
  assert.equal(hasSecurityLocation(displaySecurityActivity({}, false)), false);
  assert.equal(securityActivityCell(real?.browser), "Chrome 159.0.0.0");
  assert.equal(securityActivityCell(local?.location), "—");
  assert.equal(securityActivityCell(undefined), "—");
  const page = readFileSync("app/admin/(dashboard)/security/page.tsx", "utf8");
  for (const title of ["Device", "Browser", "OS", "Location (approx.)"]) assert.ok(page.includes('title: "' + title + '"'));
  assert.doesNotMatch(page, /<details\b|<summary\b|AuditDeviceDetails/);
  assert.match(page, /showLocation \? \[/);
  assert.match(page, /\.some\(log => hasSecurityLocation\(log\.security_activity\)\)/);
});