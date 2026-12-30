import type { OptimizerAction, OptimizerCounts } from "@/backend/src/database-optimizer";

/** An omitted or malformed count is unknown, never an eligible zero. */
export function optimizerCount(counts: Partial<OptimizerCounts> | null | undefined, action: OptimizerAction): number | undefined {
  const count = counts?.[action];
  return typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : undefined;
}

/** Clean All needs both counts to send the correct database-only expectation. */
export function optimizerActionCount(counts: Partial<OptimizerCounts> | null | undefined, action: OptimizerAction): number | undefined {
  const count = optimizerCount(counts, action);
  if (action !== "cleanAll" || count === undefined) return count;
  const cacheCount = optimizerCount(counts, "allTransients");
  return cacheCount !== undefined && cacheCount <= count ? count : undefined;
}

/** Count distinct visible maintenance items without double-counting expired
 * transients (a subset of all transients) or the aggregate Clean All count.
 * This is display-only and must never authorize a cleanup request. */
export function optimizerOverviewCount(counts: Partial<OptimizerCounts> | null | undefined, cachePartial = false): number | undefined {
  if (cachePartial) return undefined;
  const actions = [
    "revisions", "autoDrafts", "trashedPosts", "spamComments", "trashedComments",
    "archivedAuditLogs", "allTransients", "optimizeTables",
  ] as const;
  let total = 0;
  for (const action of actions) {
    const count = optimizerCount(counts, action);
    if (count === undefined) return undefined;
    total += count;
    if (!Number.isSafeInteger(total)) return undefined;
  }
  return total;
}
