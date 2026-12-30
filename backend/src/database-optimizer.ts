import { z } from "zod";

export const optimizerSettingsSchema = z.strictObject({
  maxRevisions: z.number().int().min(0).max(100),
  maxAgeDays: z.number().int().min(0).max(600),
});

export type OptimizerSettings = z.infer<typeof optimizerSettingsSchema>;
export const defaultOptimizerSettings: OptimizerSettings = { maxRevisions: 10, maxAgeDays: 30 };

export const optimizerActions = [
  "cleanAll", "revisions", "orphanedPostMeta", "autoDrafts", "trashedPosts", "spamComments",
  "trashedComments", "trackbacks", "expiredTransients", "allTransients", "optimizeTables",
  "archivedAuditLogs",
] as const;

export type OptimizerAction = typeof optimizerActions[number];
export type OptimizerCounts = Record<OptimizerAction, number>;
export const auditLogRetentionDays = 90;
export const auditArchiveRetentionDays = 30;
export const auditCleanupBatchLimit = 1000;
