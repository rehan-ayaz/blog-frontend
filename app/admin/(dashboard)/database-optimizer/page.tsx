"use client";

import { useState, type FormEvent } from "react";
import { auditArchiveRetentionDays, auditCleanupBatchLimit, auditLogRetentionDays, optimizerSettingsSchema, type OptimizerAction, type OptimizerCounts, type OptimizerSettings } from "@/backend/src/database-optimizer";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, type AdminMessage } from "@/components/admin/AdminPage";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";
import styles from "./database-optimizer.module.css";
import { optimizerActionCount, optimizerCount, optimizerOverviewCount } from "./optimizer-counts";

const endpoint = "/api/admin/database-optimizer";

const cards = [
  { action: "cleanAll", label: "Clean All", icon: "database", description: "Total counts all distinct eligible maintenance items below. Clean All clears eligible content and response caches only; archived records and table optimization run separately." },
  { action: "revisions", label: "Post Revisions", icon: "content", description: "Remove revisions outside the saved retention settings." },

  { action: "autoDrafts", label: "Auto Drafts", icon: "publishing", description: "Remove automatic drafts last updated more than seven days ago." },
  { action: "trashedPosts", label: "Trashed Posts", icon: "trash", description: "Remove eligible posts and pages in Trash. Linked or protected content is preserved." },
  { action: "spamComments", label: "Spam Comments", icon: "alert", description: "Remove eligible spam comments. Comments with replies are preserved." },
  { action: "trashedComments", label: "Trashed Comments", icon: "trash", description: "Remove eligible comments in Trash. Comments with replies are preserved." },
  { action: "archivedAuditLogs", label: "Archived Security Logs", icon: "security", description: `Permanently remove up to ${auditCleanupBatchLimit} archived audit/security records older than ${auditLogRetentionDays} days and archived for ${auditArchiveRetentionDays} days. Active and recent records are retained. Runs separately from Clean All.` },
  { action: "expiredTransients", label: "Expired Transients", icon: "refresh", description: "Remove expired local response-cache entries. Redis expires its own entries." },
  { action: "allTransients", label: "All Transients", icon: "zap", description: "Clear temporary CMS response-cache entries." },
  { action: "optimizeTables", label: "Optimize Tables", icon: "database", description: "Reclaim reusable space and refresh PostgreSQL statistics for eligible CMS tables." },
] as const;

type Status = {
  settings: OptimizerSettings;
  revision: string | null;
  counts?: Partial<OptimizerCounts>;
  unsupported?: Partial<Record<OptimizerAction, string>>;
  cachePartial: boolean;
  skipped?: Partial<Record<OptimizerAction, number>>;
};
type Draft = Record<keyof OptimizerSettings, string>;

const fields = [
  { key: "maxRevisions", label: "Revisions Max Number", max: 100, hint: "Keep this many of the most recent revisions per post. Enter 0 for no minimum count." },
  { key: "maxAgeDays", label: "Revisions Max Age", max: 600, hint: "Keep revisions newer than this many days. Enter 0 for no age protection." },
] as const;

export default function DatabaseOptimizerPage() {
  const resource = useAdminResource<Status>(endpoint);
  const [draft, setDraft] = useState<Draft>();
  const [busy, setBusy] = useState<OptimizerAction | "settings">();
  const [message, setMessage] = useState<AdminMessage>();
  const status = resource.data;
  const savedDraft = status && {
    maxRevisions: String(status.settings.maxRevisions),
    maxAgeDays: String(status.settings.maxAgeDays),
  };
  const values = draft ?? savedDraft;
  const dirty = !!draft && !!savedDraft && fields.some(({ key }) => draft[key] !== savedDraft[key]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!status || !values || busy) return;
    const validated = optimizerSettingsSchema.safeParse({
      maxRevisions: values.maxRevisions === "" ? NaN : Number(values.maxRevisions),
      maxAgeDays: values.maxAgeDays === "" ? NaN : Number(values.maxAgeDays),
    });
    if (!validated.success) {
      setMessage({ text: "Enter whole numbers within both retention ranges.", error: true });
      return;
    }
    setBusy("settings");
    setMessage(undefined);
    try {
      await adminFetch(endpoint, { method: "PUT", body: JSON.stringify({ settings: validated.data, revision: status.revision }) });
      setDraft(undefined);
      setMessage({ text: "Revision retention settings saved." });
      resource.reload();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not save retention settings.", error: true });
    } finally {
      setBusy(undefined);
    }
  }

  async function run(card: typeof cards[number]) {
    if (!status || busy || status.unsupported?.[card.action]) return;
    const count = optimizerActionCount(status.counts, card.action);
    if (count === undefined || count === 0 || (dirty && (card.action === "revisions" || card.action === "cleanAll"))) return;
    if (status.cachePartial && (card.action === "cleanAll" || card.action === "allTransients" || card.action === "expiredTransients")) return;
    const cacheCount = optimizerCount(status.counts, "allTransients");
    const notice = card.action === "cleanAll" || card.action === "trashedPosts"
      ? "\nOnly currently eligible unlinked records are permanently removed. Linked records will be skipped."
      : "";
    if (!window.confirm(`${card.label} (${count}): ${card.description}${notice}\nContinue?`)) return;
    setBusy(card.action);
    setMessage(undefined);
    try {
      const result = await adminFetch<{ removed: number; optimized: number; skipped: number; errors: string[] }>(endpoint + "/run", {
        method: "POST", body: JSON.stringify({ action: card.action, confirmed: true, revision: status.revision,
          expectedDatabaseCount: card.action === "cleanAll" ? count - (cacheCount ?? 0) :
            ["optimizeTables","expiredTransients","allTransients"].includes(card.action) ? 0 : count }),
      });
      const total = card.action === "optimizeTables" ? result.optimized : result.removed;
      const summary = card.action === "optimizeTables"
        ? `Optimized ${total} ${total === 1 ? "table" : "tables"}.`
        : `Removed ${total} ${total === 1 ? "record" : "records"}.`;
      setMessage({ text: `${summary} Skipped: ${result.skipped}. Errors: ${result.errors.length}.${result.errors.length ? " " + result.errors.join(" ") : ""}`, error: result.errors.length > 0 });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Database maintenance did not finish.", error: true });
    } finally {
      resource.reload();
      setBusy(undefined);
    }
  }

  return <div className="cf-workspace">
    <AdminPageHeader title="Database Optimizer" description="Review cleanup counts and run database maintenance."
      actions={<button type="button" className="cf-button" disabled={!!busy || resource.loading} onClick={resource.reload}>
        <AdminOutlineIcon name="refresh" size={16} /> Refresh counts
      </button>} />
    {message && <AdminFeedback message={message} />}
    <AdminResult {...resource} empty="Maintenance settings unavailable" icon="database">
      {status && values && <>
        <section className="cf-panel" aria-label="Cleanup options">
          <AdminPanelHeader title="Cleanup and Maintenance" icon="database" />
          <div className="cf-panel-body cf-form-stack">
            {status.cachePartial && <AdminFeedback message={{ error: true, text: "Shared response-cache counts are unavailable. Refresh before clearing all transients." }} />}
            <div className={styles.grid}>
              {cards.map(card => {
                const count = optimizerActionCount(status.counts, card.action);
                const unavailable = status.unsupported?.[card.action];
                const skipped = optimizerCount(status.skipped, card.action);
                const countUnavailable = count === undefined;
                const overview = card.action === "cleanAll" ? optimizerOverviewCount(status.counts, status.cachePartial) : undefined;
                const retentionUnsaved = dirty && (card.action === "revisions" || card.action === "cleanAll");
                const cacheUnavailable = status.cachePartial && (card.action === "cleanAll" || card.action === "allTransients" || card.action === "expiredTransients");
                return <article key={card.action} className={styles.card}>
                  <div className={styles.cardHeading}>
                    <span className={styles.icon}><AdminOutlineIcon name={card.icon} size={30} /></span>
                    <h3>{card.label} <span>({card.action === "cleanAll" ? `Total: ${overview?.toLocaleString() ?? "Unavailable"}` : unavailable ? "N/A" : cacheUnavailable || countUnavailable ? "Unavailable" : count.toLocaleString()})</span></h3>
                  </div>
                  <p>{unavailable ?? card.description}{card.action === "cleanAll" && <><br /><strong>Clean All eligible: {cacheUnavailable || countUnavailable ? "Unavailable" : count.toLocaleString()}</strong></>}{!unavailable && countUnavailable && <><br />Count unavailable. Refresh or update the API before running this action.</>}{!unavailable && skipped !== undefined && skipped > 0 && <><br />{skipped.toLocaleString()} protected or skipped</>}</p>
                  <button type="button" className="cf-button cf-button-small cf-button-primary" aria-label={card.label + " action"}
                    disabled={!!busy || !!unavailable || retentionUnsaved || cacheUnavailable || countUnavailable || count === 0}
                    onClick={() => void run(card)}>
                    {busy === card.action ? "Running…" : card.action === "cleanAll" ? "Clean All" : card.action === "optimizeTables" ? "Optimize" : "Clean"}
                  </button>
                </article>;
              })}
            </div>
            {dirty && <p className="cf-field-hint">Save retention settings before cleaning revisions.</p>}
          </div>
        </section>
        <section className="cf-panel" aria-label="Revision retention settings">
          <AdminPanelHeader title="Revision Retention" icon="settings" />
          <form className="cf-panel-body cf-form-stack" onSubmit={save}>
            <div className="cf-menu-item-form-grid">
              {fields.map(field => <div className="cf-field" key={field.key}>
                <label htmlFor={field.key}>{field.label}</label>
                <input id={field.key} className="cf-input" type="number" min={0} max={field.max} step={1} required
                  aria-describedby={field.key + "-help"} disabled={!!busy} value={values[field.key]}
                  onChange={event => setDraft({ ...values, [field.key]: event.target.value })} />
                <small id={field.key + "-help"} className="cf-field-hint">{field.hint}</small>
              </div>)}
            </div>
            <p className="cf-field-hint">A revision is kept if either protection applies. Saving settings runs no cleanup.</p>
            <div className="cf-row-actions">
              <button type="submit" className="cf-button cf-button-primary" disabled={!!busy || !dirty}>{busy === "settings" ? "Saving…" : "Save Settings"}</button>
            </div>
          </form>
        </section>
      </>}
    </AdminResult>
  </div>;
}
