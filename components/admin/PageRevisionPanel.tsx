"use client";

import { useState } from "react";
import { AdminPanelHeader } from "./AdminPage";
import { useAdminResource } from "./useAdminResource";
import { adminFetch } from "@/lib/admin-api";

interface PageRevision {
  id: number;
  author_name: string;
  title: string;
  content_html: string;
  created_at: string;
}

type RestoredPage = Pick<PageRevision, "title" | "content_html">;

export function PageRevisionPanel({ pageId, title, wordCount, onRestore }: {
  pageId: number;
  title: string;
  wordCount: number;
  onRestore: (page: RestoredPage) => void;
}) {
  const endpoint = `/api/admin/pages/${pageId}/revisions`;
  const revisions = useAdminResource<{ items: PageRevision[] }>(endpoint);
  const items = revisions.data?.items ?? [];
  const [compareId, setCompareId] = useState<number | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState("");

  async function restore(revision: PageRevision) {
    if (!window.confirm("Restore this revision now? The saved page title and content will be replaced, and unsaved edits to those fields will be lost. SEO, URL and publishing settings will remain unchanged.")) return;
    setRestoring(true);
    setError("");
    try {
      const result = await adminFetch<{ page: RestoredPage }>(`${endpoint}/${revision.id}/restore`, { method: "POST" });
      onRestore(result.page);
      setCompareId(null);
      revisions.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not restore revision.");
    } finally {
      setRestoring(false);
    }
  }

  return <section className="cf-panel" aria-label="Page Revisions">
    <AdminPanelHeader title={revisions.loading || revisions.error ? "Revisions" : `Revisions (${items.length})`} icon="content" />
    <div className="cf-panel-body cf-form-stack">
      {error && <small role="alert" className="cf-field-hint">{error}</small>}
      {revisions.loading ? <span className="cf-field-hint">Loading revisions.</span> : revisions.error ?
        <><span className="cf-field-hint" role="alert">{revisions.error}</span><button type="button" className="cf-button cf-button-small" onClick={revisions.reload}>Retry</button></> :
        items.length === 0 ? <span className="cf-field-hint">No saved revisions yet.</span> :
        items.slice(0, 6).map(rev => <div key={rev.id} className="pb-2" style={{ borderBottom: "1px solid var(--cf-border, #e5e7eb)", overflowWrap: "anywhere" }}>
          <div style={{ fontSize: 13 }}><strong>{rev.author_name}</strong> &middot; {new Date(rev.created_at).toLocaleString()}</div>
          <div className="cf-actions mt-1">
            <button type="button" className="cf-button cf-button-small" disabled={restoring} onClick={() => setCompareId(compareId === rev.id ? null : rev.id)}>{compareId === rev.id ? "Close Compare" : "Compare"}</button>
            <button type="button" className="cf-button cf-button-small cf-button-primary" disabled={restoring} onClick={() => void restore(rev)}>Restore</button>
          </div>
          {compareId === rev.id && <div className="mt-2 p-2" style={{ background: "rgba(0,0,0,0.03)", borderRadius: 6, fontSize: 12 }}>
            <div><strong>Revision Title:</strong> {rev.title}</div>
            <div><strong>Current Title:</strong> {title}</div>
            <div className="mt-1"><strong>Revision Length:</strong> {rev.content_html.replace(/<[^>]+>/g, " ").trim().split(/\s+/).filter(Boolean).length} words vs Current {wordCount} words</div>
          </div>}
        </div>)}
    </div>
  </section>;
}
