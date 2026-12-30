import { promises as fs } from "node:fs";
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { metricNames, parseVital, type VitalsSummary } from "./aggregate";

const hourMs = 3_600_000;
const slots = 7 * 24;
const maxFileBytes = 4096;
const limits = { CLS: 0.25, INP: 500, LCP: 4000 } as const;
const folderName = "contentflow-vitals-v1";

function slotFile(hour: number): string {
  return `hour-${String((hour / hourMs) % slots).padStart(3, "0")}.json`;
}

export function getVitalsStoragePath(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  if (!isAbsolute(raw.trim())) throw new Error("Web Vitals storage requires an absolute directory");
  const parent = resolve(raw.trim());
  if (parent === parse(parent).root) throw new Error("Select a dedicated directory; do not use the filesystem root");
  const subpath = relative(process.cwd(), resolve(parent));
  if (!subpath || (subpath !== ".." && !subpath.startsWith(".." + sep) && !isAbsolute(subpath))) {
    throw new Error("Choose a Web Vitals storage directory outside the checkout");
  }
  return join(parent, folderName);
}

function assertOutsideCheckout(directory: string): void {
  const subpath = relative(process.cwd(), directory);
  if (!subpath || (subpath !== ".." && !subpath.startsWith(".." + sep) && !isAbsolute(subpath))) {
    throw new Error("Choose a Web Vitals storage directory outside the checkout");
  }
}

export function parseSummary(input: unknown): VitalsSummary | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  if (!("windowStart" in input) || !("windowMinutes" in input) || !("samples" in input)) return null;
  const { windowStart, windowMinutes, samples } = input;
  if (typeof windowStart !== "number" || !Number.isSafeInteger(windowStart) || windowStart < 0 || windowStart % hourMs !== 0) return null;
  if (windowMinutes !== 60 || !Array.isArray(samples) || !samples.length || samples.length > metricNames.length) return null;
  const validated: VitalsSummary["samples"] = [];
  const used = new Set<string>();
  let total = 0;
  for (const sample of samples) {
    if (!sample || typeof sample !== "object") return null;
    const metric = parseVital({ name: sample.name, value: sample.mean });
    const count = sample.count;
    if (!metric || used.has(metric.name) || typeof count !== "number" || !Number.isSafeInteger(count) || count < 10 || count > 72_000) return null;
    total += count;
    if (total > 72_000) return null;
    used.add(metric.name);
    validated.push({ name: metric.name, count, mean: metric.value });
  }
  return { windowStart, windowMinutes, samples: validated };
}

export async function writeVitalsSummary(directory: string, summary: VitalsSummary): Promise<void> {
  const valid = parseSummary(summary);
  if (!valid) throw new Error("Invalid Web Vitals aggregate");
  // The operator provisions the dedicated parent. Reject paths into source and
  // symlinked aggregate directories before writing bounded summaries.
  const parent = await fs.realpath(dirname(directory));
  assertOutsideCheckout(parent);
  try { await fs.mkdir(directory); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const actual = await fs.realpath(directory);
  assertOutsideCheckout(actual);
  if (relative(actual, resolve(directory)) !== "") throw new Error("Web Vitals storage must not be a linked directory");
  const destination = join(actual, slotFile(valid.windowStart));
  const scratch = `${destination}.pending`;
  try {
    if (!(await fs.lstat(scratch)).isFile()) throw new Error("Invalid local aggregate scratch file");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const handle = await fs.open(scratch, "w");
  try {
    await handle.writeFile(JSON.stringify(valid) + "\n", "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(scratch, destination);
}

export function createVitalsFileSink(directory: string, reportFailure: () => void) {
  let busy = false;
  let pending: VitalsSummary | undefined;
  return async (summary: VitalsSummary): Promise<void> => {
    pending = summary;
    if (busy) return;
    busy = true;
    try {
      while (pending) {
        const latest = pending;
        pending = undefined;
        try {
          await writeVitalsSummary(directory, latest);
        } catch {
          reportFailure();
        }
      }
    } finally {
      busy = false;
    }
  };
}

export async function readLatestVitalsSummary(directory: string, now = Date.now()): Promise<VitalsSummary | null> {
  let actual: string;
  try { actual = await fs.realpath(directory); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  assertOutsideCheckout(actual);
  if (relative(actual, resolve(directory)) !== "") throw new Error("Web Vitals storage must not be a linked directory");
  const currentHour = Math.floor(now / hourMs) * hourMs;
  for (let offset = 1; offset <= slots; offset++) {
    const expectedHour = currentHour - offset * hourMs;
    if (expectedHour < 0) break;
    const file = join(actual, slotFile(expectedHour));
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.size > maxFileBytes) continue;
      const valid = parseSummary(JSON.parse(await fs.readFile(file, "utf8")));
      if (valid?.windowStart === expectedHour) return valid;
    } catch (error) {
      if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      // A missing or interrupted slot is not a current observation.
    }
  }
  return null;
}

export function checkVitalsSummary(summary: VitalsSummary | null, now = Date.now()) {
  if (!summary) return { state: "no-samples" as const, exceeded: [] };
  if (now - (summary.windowStart + hourMs) > hourMs * 2) return { state: "stale" as const, exceeded: [] };
  const exceeded = summary.samples.filter(({ name, mean }) => name in limits && mean >= limits[name as keyof typeof limits]);
  return { state: exceeded.length ? "degraded" as const : "observed" as const, exceeded };
}
