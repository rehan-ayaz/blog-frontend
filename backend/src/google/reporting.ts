import type { GoogleSettings } from "./contracts.js";

export type ReportSettings = Extract<GoogleSettings, { service: "ga4" | "search_console" }>;
export type ReportDays = 7 | 28 | 90;
export type ReportRow = { label: string; values: (number | null)[] };
export type GoogleReport = {
  days: ReportDays;
  totals: (number | null)[];
  trend: ReportRow[];
  breakdown: ReportRow[];
  pages: ReportRow[];
};
type Call = (url: string, body: object) => Promise<unknown>;
type Row = Record<string, unknown>;
const asObject = (value: unknown): Row => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const rows = (value: unknown) => list(asObject(value).rows).map(asObject);
const number = (value: unknown) => {
  const n = typeof value === "number" || typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const str = (value: unknown) => typeof value === "string" ? value.slice(0, 512) : "";
const scValues = (row: Row) => ["clicks", "impressions", "ctr", "position"].map((key) => number(row[key]));
const gaValues = (row: Row, length: number) => Array.from({ length }, (_, index) => number(asObject(list(row.metricValues)[index]).value));
const gaMetrics = ["activeUsers", "sessions", "screenPageViews", "engagementRate"];
const dateKey = /^\d{4}-\d{2}-\d{2}$/;

function mapped(data: unknown, label: (row: Row) => string, values: (row: Row) => (number | null)[]): ReportRow[] {
  return rows(data).flatMap((row) => {
    const key = label(row);
    return key ? [{ label: key, values: values(row) }] : [];
  });
}

function searchDate(now: Date, daysAgo: number) {
  const part = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (key: string) => Number(part.find(({ type }) => type === key)?.value);
  return new Date(Date.UTC(get("year"), get("month") - 1, get("day") - daysAgo)).toISOString().slice(0, 10);
}

export async function loadGoogleReport(settings: ReportSettings, days: ReportDays, call: Call, now = new Date()): Promise<GoogleReport> {
  if (settings.service === "search_console") {
    const endpoint = "https://www.googleapis.com/webmasters/v3/sites/" + encodeURIComponent(settings.propertyUrl) + "/searchAnalytics/query";
    // Search Console dates use Pacific Time. Only finalized web-search rows are reported.
    const base = { startDate: searchDate(now, days + 2), endDate: searchDate(now, 3), type: "web", dataState: "final" };
    const [totals, trend, devices, pages] = await Promise.all([
      call(endpoint, { ...base, rowLimit: 1 }),
      call(endpoint, { ...base, dimensions: ["date"], rowLimit: days }),
      call(endpoint, { ...base, dimensions: ["device"], rowLimit: 10 }),
      call(endpoint, { ...base, dimensions: ["page"], rowLimit: 8 })
    ]);
    const label = (row: Row) => str(list(row.keys)[0]);
    return {
      days, totals: scValues(rows(totals)[0] ?? {}),
      trend: mapped(trend, label, scValues).filter((row) => dateKey.test(row.label)).sort((a, b) => a.label.localeCompare(b.label)),
      breakdown: mapped(devices, label, scValues),
      pages: mapped(pages, label, scValues)
    };
  }
  const endpoint = "https://analyticsdata.googleapis.com/v1beta/properties/" + settings.propertyId + ":runReport";
  const base = {
    dateRanges: [{ startDate: days + "daysAgo", endDate: "yesterday" }],
    dimensionFilter: { filter: { fieldName: "streamId", stringFilter: { matchType: "EXACT", value: settings.streamId } } }
  };
  const metrics = (names: string[]) => names.map((name) => ({ name }));
  const report = (dimensions: string[], names: string[], limit: number, orderBys?: object[]) => call(endpoint, {
    ...base, dimensions: dimensions.map((name) => ({ name })), metrics: metrics(names), limit: String(limit), ...(orderBys ? { orderBys } : {})
  });
  const [totals, trend, channels, pages] = await Promise.all([
    report([], gaMetrics, 1),
    report(["date"], gaMetrics, days),
    report(["sessionDefaultChannelGroup"], ["sessions"], 50, [{ metric: { metricName: "sessions" }, desc: true }]),
    report(["unifiedPagePathScreen"], ["screenPageViews"], 8, [{ metric: { metricName: "screenPageViews" }, desc: true }])
  ]);
  const label = (row: Row) => str(asObject(list(row.dimensionValues)[0]).value);
  const day = (row: Row) => label(row).replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
  return {
    days, totals: gaValues(rows(totals)[0] ?? {}, 4),
    trend: mapped(trend, day, (row) => gaValues(row, 4)).filter((row) => dateKey.test(row.label)).sort((a, b) => a.label.localeCompare(b.label)),
    breakdown: mapped(channels, label, (row) => gaValues(row, 1)),
    pages: mapped(pages, label, (row) => gaValues(row, 1))
  };
}
