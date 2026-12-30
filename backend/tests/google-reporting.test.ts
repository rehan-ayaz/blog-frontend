import assert from "node:assert/strict";
import test from "node:test";
import { loadGoogleReport } from "../src/google/reporting.js";

test("Search Console report uses the chosen property, finalized Pacific dates and provider totals", async () => {
  const calls: object[] = [];
  const data = await loadGoogleReport({ service: "search_console", enabled: true, propertyUrl: "sc-domain:example.test", verificationToken: "" }, 7, async (url, request) => {
    assert.equal(url, "https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.test/searchAnalytics/query");
    calls.push(request);
    const { dimensions, startDate, endDate, dataState } = request as { dimensions?: string[]; startDate: string; endDate: string; dataState: string };
    assert.equal(startDate, "2026-12-07");
    assert.equal(endDate, "2026-12-13");
    assert.equal(dataState, "final");
    switch (dimensions?.[0]) {
      case "date": return { rows: [
        { keys: ["2026-12-12"], clicks: 7, impressions: 10, ctr: .7, position: 4 },
        { keys: ["2026-12-09"], clicks: 0, impressions: 5, ctr: 0, position: 16 }
      ] };
      case "device": return { rows: [{ keys: ["MOBILE"], clicks: 7 }] };
      case "page": return { rows: [{ keys: ["https://example.test/test"], clicks: 7 }] };
      default: return { rows: [{ clicks: 7, impressions: 15, ctr: 7 / 15, position: 8 }] };
    }
  }, new Date("2026-12-17T04:00:00Z"));
  assert.equal(calls.length, 4);
  assert.deepEqual(data.totals, [7, 15, 7 / 15, 8]);
  assert.deepEqual(data.trend.map((row) => [row.label, row.values[0]]), [["2026-12-09", 0], ["2026-12-12", 7]]);
  assert.equal(data.breakdown[0]?.label, "MOBILE");
  assert.equal(data.pages[0]?.label, "https://example.test/test");
});

test("Analytics reports filter the saved web stream and preserve aggregate active users", async () => {
  const data = await loadGoogleReport({ service: "ga4", enabled: true, propertyId: "123", streamId: "456", measurementId: "G-TEST123", sendPageViews: true }, 28, async (url, request) => {
    assert.equal(url, "https://analyticsdata.googleapis.com/v1beta/properties/123:runReport");
    const body = request as { dimensionFilter: unknown; dateRanges: unknown; dimensions: { name: string }[] };
    assert.deepEqual(body.dimensionFilter, { filter: { fieldName: "streamId", stringFilter: { matchType: "EXACT", value: "456" } } });
    assert.deepEqual(body.dateRanges, [{ startDate: "28daysAgo", endDate: "yesterday" }]);
    const row = (label: string, values: string[]) => ({ dimensionValues: [{ value: label }], metricValues: values.map((value) => ({ value })) });
    switch (body.dimensions[0]?.name) {
      case "date": return { rows: [row("20261202", ["12", "13", "17", "0.85"]), row("20261201", ["14", "15", "18", "0.8"])] };
      case "sessionDefaultChannelGroup": return { rows: [row("Organic Search", ["15"])] };
      case "unifiedPagePathScreen": return { rows: [row("/example", ["18"])] };
      default: return { rows: [row("", ["20", "28", "35", "0.82"])] };
    }
  });
  assert.deepEqual(data.totals, [20, 28, 35, .82]);
  assert.equal(data.trend[0]?.label, "2026-12-01");
  assert.equal(data.breakdown[0]?.values[0], 15);
  assert.equal(data.pages[0]?.values[0], 18);
});

test("Reporting never fabricates values and reports upstream failures", async () => {
  const settings = { service: "search_console", enabled: true, propertyUrl: "sc-domain:example.test", verificationToken: "" } as const;
  const empty = await loadGoogleReport(settings, 90, async () => ({}));
  assert.deepEqual(empty, { days: 90, totals: [null, null, null, null], trend: [], breakdown: [], pages: [] });
  await assert.rejects(loadGoogleReport(settings, 28, async () => { throw new Error("Google rejected access"); }), /rejected access/);
});
