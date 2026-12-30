"use client";

import { useReportWebVitals } from "next/web-vitals";

const coreMetrics = new Set(["CLS", "FCP", "INP", "LCP", "TTFB"]);

let sampled: boolean | undefined;
const configuredRate=Number(process.env.NEXT_PUBLIC_CONTENTFLOW_VITALS_SAMPLE_RATE ?? (process.env.NODE_ENV==="production"?"0.1":"1"));
const sampleRate=Number.isFinite(configuredRate)?Math.min(1,Math.max(0,configuredRate)):0.1;
function reportVital(metric: { name: string; value: number }) {
  sampled ??= Math.random() < sampleRate;
  if (!sampled) return;
  if (!coreMetrics.has(metric.name) || !Number.isFinite(metric.value)) return;
  const scale = metric.name === "CLS" ? 1000 : 1;
  const payload = JSON.stringify({ name: metric.name, value: Math.round(metric.value * scale) / scale });

  // Standalone best-effort telemetry; no cookies, path, or visitor identifiers.
  void fetch("/api/vitals", {
    method: "POST",
    body: payload,
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    keepalive: true,
    cache: "no-store",
    referrerPolicy: "no-referrer"
  }).catch(() => {});
}

export function WebVitalsReporter() {
  useReportWebVitals(reportVital);
  return null;
}
