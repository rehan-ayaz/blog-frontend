import test from "node:test";
import assert from "node:assert/strict";
import { parseVital, VitalsAggregator, type VitalsSummary } from "../app/api/vitals/aggregate";
import { POST } from "../app/api/vitals/route";

test("only supported finite metrics without identifying fields are accepted", () => {
  assert.deepEqual(parseVital({ name: "CLS", value: 0.032 }), { name: "CLS", value: 0.032 });
  for (const sample of [null, [], { name: "unknown", value: 0 }, { name: "LCP", value: -1 },
    { name: "LCP", value: Infinity }, { name: "LCP", value: "11" }, { name: "CLS", value: 11 },
    { name: "INP", value: 120001 }, { name: "FCP", value: 100, path: "/example" }]) {
    assert.equal(parseVital(sample), null);
  }
});

test("only aggregate totals for sufficient samples are released on hour rollover", () => {
  const summaries: VitalsSummary[] = [];
  const collector = new VitalsAggregator((summary) => { summaries.push(summary); });
  for (let i = 0; i < 10; i++) {
    assert.equal(collector.record({ name: "LCP", value: 1000 + i * 100 }, 1200), true);
    assert.equal(collector.record({ name: "CLS", value: 0.028 }, 1200), true);
  }
  collector.record({ name: "INP", value: 100 }, 1200);
  assert.deepEqual(summaries, []);
  collector.record({ name: "TTFB", value: 100 }, 3600000);
  assert.deepEqual(summaries, [{
    windowStart: 0,
    windowMinutes: 60,
    samples: [{ name: "CLS", count: 10, mean: 0.028 }, { name: "LCP", count: 10, mean: 1450 }]
  }]);
  collector.record({ name: "TTFB", value: 100 }, 7200000);
  assert.equal(summaries.length, 1);
});

test("per-process minute budget is bounded and resets for a new minute", () => {
  const collector = new VitalsAggregator(() => {});
  for (let i = 0; i < 1200; i++) assert.equal(collector.record({ name: "FCP", value: 100 }, 1200), true);
  assert.equal(collector.record({ name: "FCP", value: 100 }, 59999), false);
  assert.equal(collector.record({ name: "FCP", value: 100 }, 60000), true);
});

test("collection endpoint accepts a valid fixture and returns bounded status-only responses", async () => {
  const req = (body: string, headers: Record<string, string> = {}) => new Request("http://localhost/api/vitals", {
    method: "POST",
    body,
    headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", ...headers }
  });
  const good = await POST(req('{"name":"LCP","value":1100}'));
  assert.equal(good.status, 202);
  assert.equal(await good.text(), "");
  assert.equal(good.headers.get("cache-control"), "no-store");
  assert.equal((await POST(req("not json"))).status, 400);
  assert.equal((await POST(req('{"name":"LCP","value":1100}', { "Content-Type": "text/plain" }))).status, 415);
  assert.equal((await POST(req('{"name":"LCP","value":1100}', { "Sec-Fetch-Site": "cross-site" }))).status, 403);
  assert.equal((await POST(req(" ".repeat(257)))).status, 413);
});


test("frontend forwards only anonymous validated metrics, handles shared throttling and fails closed", async t=>{
 const old={NODE_ENV:process.env.NODE_ENV,API_INTERNAL_URL:process.env.API_INTERNAL_URL};
 t.after(()=>{for(const [k,v] of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v});
 Object.assign(process.env,{NODE_ENV:"development",API_INTERNAL_URL:"http://127.0.0.1:44444"});
 let status=202,calls=0;
 t.mock.method(globalThis,"fetch",async(url:URL,init:RequestInit)=>{
  calls++;assert.equal(String(url),"http://127.0.0.1:44444/api/vitals");
  assert.deepEqual(JSON.parse(String(init.body)),{name:"INP",value:80});
  assert.equal(init.credentials,"omit");assert.equal(init.redirect,"error");assert.deepEqual(init.headers,{"Content-Type":"application/json"});
  return new Response(null,{status});
 });
 const make=()=>new Request("http://localhost/api/vitals",{method:"POST",headers:{"Content-Type":"application/json","Sec-Fetch-Site":"same-origin",Cookie:"fixture=secret"},body:'{"name":"INP","value":80}'});
 assert.equal((await POST(make())).status,202);status=429;assert.equal((await POST(make())).status,429);
 status=503;assert.equal((await POST(make())).status,503);assert.equal(calls,3);
});
