import { checkVitalsSummary, getVitalsStoragePath, readLatestVitalsSummary } from "../app/api/vitals/storage";

async function main() {
  const directory = getVitalsStoragePath(process.env.CONTENTFLOW_VITALS_DIR);
  if (!directory) {
    console.warn("Web Vitals storage is off. Set CONTENTFLOW_VITALS_DIR to the same dedicated D: directory as the frontend.");
    process.exitCode = 2;
    return;
  }
  const summary = await readLatestVitalsSummary(directory);
  const result = checkVitalsSummary(summary);
  if (result.state === "no-samples" || result.state === "stale") {
    console.warn("Web Vitals: no recent aggregate. Confirm reporting is enabled, the frontend stayed up across a UTC hour, and enough reports arrived.");
    process.exitCode = 2;
    return;
  }
  console.info(JSON.stringify({ state: result.state, aggregate: summary, thresholdBreaches: result.exceeded }));
  if (result.state === "degraded") {
    console.warn("Web Vitals: investigate reported layout shifts (CLS), interactions/main-thread work (INP), or the slow primary content (LCP).");
    process.exitCode = 1;
  }
}

void main().catch(() => {
  console.error("Web Vitals: could not read the dedicated D: aggregate folder. Check its configuration and permissions.");
  process.exitCode = 2;
});
