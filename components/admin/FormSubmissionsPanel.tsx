"use client";

import { useEffect, useState } from "react";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminFeedback, AdminPanelHeader, AdminResult, AdminStatus, type AdminMessage } from "@/components/admin/AdminPage";
import { SubmissionDetailsDialog } from "./SubmissionDetailsDialog";
import { AdminSearchInput } from "@/components/admin/AdminSearchInput";
import { adminFetch, adminFetchResponse } from "@/lib/admin-api";
import { refreshNotificationCounts } from "@/lib/admin-notifications";

interface SubmissionFile {
  id: number;
  field_name: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  file_url: string;
}

export interface SubmissionRow {
  id: number;
  form_id: number | null;
  form_uid_snapshot: string;
  form_name_snapshot: string;
  data: Record<string, unknown>;
  status: "unread" | "read";
  ip_address: string;
  user_agent: string;
  created_at: string;
  files?: SubmissionFile[];
}

interface FormOption {
  id: number;
  name: string;
}

type SubmissionStatus = "all" | "unread" | "read";

export function FormSubmissionsPanel({
  fixedFormId,
  status,
  onStatusChange,
}: {
  fixedFormId?: number;
  status?: SubmissionStatus;
  onStatusChange?: (status: SubmissionStatus) => void;
}) {
  const [items, setItems] = useState<SubmissionRow[]>([]);
  const [total, setTotal] = useState(0);
  const [forms, setForms] = useState<FormOption[]>([]);
  const [formFilter, setFormFilter] = useState(fixedFormId ? String(fixedFormId) : "all");
  const [localStatus, setLocalStatus] = useState<SubmissionStatus>("all");
  const statusFilter = status ?? localStatus;
  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [pagination, setPagination] = useState<{ status: SubmissionStatus; page: number }>({ status: statusFilter, page: 1 });
  const page = pagination.status === statusFilter ? pagination.page : 1;
  const limit = 15;

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [activeSub, setActiveSub] = useState<SubmissionRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState<AdminMessage>();
  const [busy, setBusy] = useState(false);

  function setPage(page: number) {
    setPagination({ status: statusFilter, page });
  }

  async function loadSubmissions(targetPage = page) {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams({
        form_id: formFilter,
        status: statusFilter,
        page: String(targetPage),
        limit: String(limit),
      });
      if (search.trim()) qs.set("search", search.trim());
      if (dateFrom) qs.set("date_from", dateFrom);
      if (dateTo) qs.set("date_to", dateTo);

      const res = await adminFetch<{ items: SubmissionRow[]; total: number }>(`/api/admin/forms/submissions?${qs.toString()}`);
      setItems(res.items ?? []);
      setTotal(res.total ?? 0);
      setSelectedIds([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load submissions.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!fixedFormId) {
      void adminFetch<{ items: FormOption[] }>("/api/admin/forms?limit=50")
        .then((res) => setForms(res.items ?? []))
        .catch(() => {});
    }
  }, [fixedFormId]);

  useEffect(() => {
    void loadSubmissions(page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formFilter, statusFilter, page]);

  async function toggleStatus(sub: SubmissionRow) {
    const next = sub.status === "read" ? "unread" : "read";
    try {
      await adminFetch(`/api/admin/forms/submissions/${sub.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: next }),
      });
      refreshNotificationCounts();
      setActiveSub((current) => current?.id === sub.id ? { ...current, status: next } : current);
      if (statusFilter === "all") {
        setItems((prev) => prev.map((s) => (s.id === sub.id ? { ...s, status: next } : s)));
      } else {
        await loadSubmissions(page);
      }
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not update submission status.", error: true });
    }
  }

  async function deleteOne(id: number) {
    if (!confirm("Delete this submission permanently?")) return;
    setBusy(true);
    try {
      await adminFetch(`/api/admin/forms/submissions/${id}`, { method: "DELETE" });
      refreshNotificationCounts();
      if (activeSub?.id === id) setActiveSub(null);
      setMessage({ text: "Submission deleted." });
      await loadSubmissions(page);
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Delete failed.", error: true });
    } finally {
      setBusy(false);
    }
  }

  async function bulkDelete() {
    if (selectedIds.length === 0) return;
    if (!confirm(`Delete ${selectedIds.length} selected submissions?`)) return;
    setBusy(true);
    try {
      await adminFetch("/api/admin/forms/submissions/bulk-delete", {
        method: "POST",
        body: JSON.stringify({ ids: selectedIds }),
      });
      refreshNotificationCounts();
      setMessage({ text: `Deleted ${selectedIds.length} submissions.` });
      await loadSubmissions(1);
      setPage(1);
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Bulk delete failed.", error: true });
    } finally {
      setBusy(false);
    }
  }

  async function exportFile(format: "csv" | "xls") {
    try {
      const res = await adminFetchResponse(`/api/admin/forms/submissions/export?form_id=${encodeURIComponent(formFilter)}&format=${format}`);
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `form-submissions-${Date.now()}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Export failed.", error: true });
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <section className="cf-panel">
      <AdminPanelHeader
        title="Form Submissions"
        description="Inspect entries, mark read/unread, delete, or export to CSV/Excel."
        icon="engagement"
        action={
          <div className="cf-row-actions">
            <button type="button" className="cf-button cf-button-small" onClick={() => void exportFile("csv")}>
              Export CSV
            </button>
            <button type="button" className="cf-button cf-button-small" onClick={() => void exportFile("xls")}>
              Export Excel
            </button>
          </div>
        }
      />

      {message && <AdminFeedback message={message} />}

      <form
        className="cf-filter-fields cf-list-filters" data-filters="many"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          void loadSubmissions(1);
        }}
      >
        <label className="cf-field"><span>Search</span><AdminSearchInput ariaLabel="Search submissions" placeholder="Search submissions..." value={search} onChange={setSearch} /></label>
        {!fixedFormId && (
          <label className="cf-field"><span>Form</span><select className="cf-input" value={formFilter} onChange={(e) => { setFormFilter(e.target.value); setPage(1); }}>
            <option value="all">All Forms</option>
            {forms.map((f) => (
              <option key={f.id} value={f.id}>{f.name}</option>
            ))}
          </select></label>
        )}
        <label className="cf-field"><span>Status</span><select className="cf-input" aria-label="Submission status" value={statusFilter} onChange={(e) => {
          const next = e.target.value as SubmissionStatus;
          setPage(1);
          if (onStatusChange) onStatusChange(next);
          else setLocalStatus(next);
        }}>
          <option value="all">All Status</option>
          <option value="unread">Unread</option>
          <option value="read">Read</option>
        </select></label>
        <label className="cf-field"><span>Date from</span><input type="date" className="cf-input" aria-label="Date from" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} /></label>
        <label className="cf-field"><span>Date to</span><input type="date" className="cf-input" aria-label="Date to" value={dateTo} onChange={(e) => setDateTo(e.target.value)} /></label>
        <button type="submit" className="cf-button"><AdminOutlineIcon name="filter" size={16} /> Filter</button>
      </form>

      {!loading && !error && items.length > 0 && (
        <div className="cf-panel-toolbar">
          <label className="cf-check"><input type="checkbox" className="cf-check-input" aria-label="Select all visible submissions"
            checked={items.every((item) => selectedIds.includes(item.id))} disabled={busy}
            onChange={(event) => setSelectedIds(event.target.checked ? items.map((item) => item.id) : [])} />
            {selectedIds.length ? selectedIds.length + " selected" : "Select All"}</label>
          <button type="button" className="cf-button cf-button-small cf-button-danger" disabled={busy || !selectedIds.length} onClick={() => void bulkDelete()}>
            <AdminOutlineIcon name="trash" size={14} /> Bulk Delete
          </button>
        </div>
      )}

      <AdminResult loading={loading} error={error} reload={() => void loadSubmissions(page)} empty="No submissions found" icon="engagement">
        {items.length > 0 && (
          <div className="cf-table-frame">
            <table className="cf-data-table cf-admin-list" role="table" aria-label="Form submissions">
              <thead>
                <tr>
                  <th scope="col" className="cf-post-select"><span className="cf-visually-hidden">Selected</span></th>
                  <th>Form</th>
                  <th>Preview Data</th>
                  <th>Status</th>
                  <th>Submitted</th>
                  <th data-layout="actions">Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((sub) => {
                  const previewPairs = Object.entries(sub.data || {}).slice(0, 2);
                  return (
                    <tr key={sub.id}>
                      <td className="cf-post-select">
                        <input
                          type="checkbox"
                          className="cf-check-input"
                          checked={selectedIds.includes(sub.id)}
                          onChange={(e) =>
                            setSelectedIds((prev) => (e.target.checked ? [...prev, sub.id] : prev.filter((x) => x !== sub.id)))
                          }
                        />
                      </td>
                      <td>
                        <strong className="cf-cell-title">{sub.form_name_snapshot || "Deleted Form"}</strong>
                        <span className="cf-cell-meta">{sub.form_uid_snapshot}</span>
                      </td>
                      <td>
                        {previewPairs.length > 0
                          ? previewPairs.map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`).join(" · ").slice(0, 90)
                          : "—"}
                      </td>
                      <td><AdminStatus value={sub.status} /></td>
                      <td><span className="cf-muted">{new Date(sub.created_at).toLocaleString()}</span></td>
                      <td data-layout="actions">
                        <div className="cf-row-actions" style={{ justifyContent: "flex-end" }}>
                          <button
                            type="button"
                            className="cf-button cf-button-small"
                            onClick={() => {
                              setActiveSub(sub);
                              if (sub.status === "unread") void toggleStatus(sub);
                            }}
                          >
                            View
                          </button>
                          <button type="button" className="cf-button cf-button-small" onClick={() => void toggleStatus(sub)}>
                            {sub.status === "read" ? "Mark Unread" : "Mark Read"}
                          </button>
                          <button type="button" className="cf-button cf-button-small cf-button-danger" onClick={() => void deleteOne(sub.id)}>
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </AdminResult>

      {total > limit && (
        <div className="cf-panel-toolbar">
          <span className="cf-list-count">Page {page} of {totalPages} ({total} total)</span>
          <div className="cf-row-actions">
            <button type="button" className="cf-button cf-button-small" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <button type="button" className="cf-button cf-button-small" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
              Next
            </button>
          </div>
        </div>
      )}

      {activeSub && <SubmissionDetailsDialog submission={activeSub} onClose={() => setActiveSub(null)} />}
    </section>
  );
}
