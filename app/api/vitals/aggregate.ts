import { metricNames, type MetricName, type Vital } from "../../../backend/src/vitals-contracts";
export { metricNames, parseVital, type Vital } from "../../../backend/src/vitals-contracts";
export type VitalsSummary = {
  windowStart: number;
  windowMinutes: number;
  samples: { name: MetricName; count: number; mean: number }[];
};

const hourMs = 60 * 60 * 1000;
const minuteMs = 60 * 1000;
const perMinuteLimit = 1200;
const minReportSamples = 10;

/** Process-local aggregate only. No routes, identifiers, or samples are retained. */
export class VitalsAggregator {
  private windowStart: number | null = null;
  private minuteStart: number | null = null;
  private acceptedThisMinute = 0;
  private pendingReport: void | Promise<void> = undefined;
  private totals = new Map<MetricName, { count: number; sum: number }>();

  constructor(private readonly report: (summary: VitalsSummary) => void | Promise<void>) {}

  async settleReport(): Promise<void> { await this.pendingReport; }

  record(sample: Vital, now = Date.now()): boolean {
    const hour = Math.floor(now / hourMs) * hourMs;
    const minute = Math.floor(now / minuteMs) * minuteMs;

    if (this.windowStart === null) this.windowStart = hour;
    if (this.minuteStart === null || minute > this.minuteStart) {
      this.minuteStart = minute;
      this.acceptedThisMinute = 0;
    }
    if (hour > this.windowStart) {
      const previous = this.windowStart;
      const samples: VitalsSummary["samples"] = [];
      for (const name of metricNames) {
        const total = this.totals.get(name);
        if (!total || total.count < minReportSamples) continue;
        const scale = name === "CLS" ? 1000 : 1;
        samples.push({ name, count: total.count, mean: Math.round(total.sum / total.count * scale) / scale });
      }
      this.windowStart = hour;
      this.totals.clear();
      if (samples.length > 0) this.pendingReport = this.report({ windowStart: previous, windowMinutes: 60, samples });
    }

    if (this.acceptedThisMinute >= perMinuteLimit) return false;
    this.acceptedThisMinute++;
    const existing = this.totals.get(sample.name) ?? { count: 0, sum: 0 };
    existing.count++;
    existing.sum += sample.value;
    this.totals.set(sample.name, existing);
    return true;
  }
}
