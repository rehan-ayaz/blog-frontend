"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import {
  AdminFeedback,
  AdminPageHeader,
  AdminPanelHeader,
  AdminResult,
  AdminStatus,
  AdminTable,
  type AdminMessage,
} from "@/components/admin/AdminPage";
import { AdminSearchInput } from "@/components/admin/AdminSearchInput";
import { FormBuilderWorkspace } from "@/components/admin/FormBuilderWorkspace";
import { FormSubmissionsPanel } from "@/components/admin/FormSubmissionsPanel";
import { FormEmailTemplatePanel } from "@/components/admin/FormEmailTemplatePanel";
import { adminFetch } from "@/lib/admin-api";

interface FormListItem {
  id: number;
  form_uid: string;
  name: string;
  slug: string;
  description: string;
  status: "published" | "draft";
  submission_count: number;
  created_at: string;
  updated_at: string;
}

export default function AdminFormsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const view = params.get("view") === "email-template" ? "email-template" : params.get("view") === "submissions" ? "submissions" : "forms";
  const requestedStatus = params.get("status");
  const submissionStatus = requestedStatus === "unread" || requestedStatus === "read" ? requestedStatus : "all";
  const requestedId = Number(params.get("edit"));
  const urlEditId = Number.isSafeInteger(requestedId) && requestedId > 0 && requestedId <= 2147483647 ? requestedId : null;
  const [editingFormId, setEditingFormId] = useState<number | null>(urlEditId);
  const [editingInitialMode, setEditingInitialMode] = useState<"builder" | "settings" | "submissions">("builder");

  const [items, setItems] = useState<FormListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState({ all: 0, published: 0, draft: 0 });
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sortBy, setSortBy] = useState("updated");
  const [sortDir, setSortDir] = useState("desc");
  const [page, setPage] = useState(1);
  const limit = 10;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState<AdminMessage>();
  const [busyId, setBusyId] = useState<number | null>(null);

  // Create Form Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [creating, setCreating] = useState(false);

  // Delete Confirmation Modal
  const [deleteTarget, setDeleteTarget] = useState<FormListItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function loadForms(targetPage = page) {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams({
        status: statusFilter,
        sort: sortBy,
        dir: sortDir,
        page: String(targetPage),
        limit: String(limit),
      });
      if (search.trim()) qs.set("search", search.trim());
      const res = await adminFetch<{
        items: FormListItem[];
        total: number;
        counts: { all: number; published: number; draft: number };
      }>(`/api/admin/forms?${qs.toString()}`);
      setItems(res.items ?? []);
      setTotal(res.total ?? 0);
      setCounts(res.counts ?? { all: 0, published: 0, draft: 0 });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load forms.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadForms(page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, sortBy, sortDir, page]);

  useEffect(() => {
    setEditingFormId(view === "forms" ? urlEditId : null);
    setEditingInitialMode("builder");
  }, [view, urlEditId]);

  async function handleCreateForm(e: FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    setMessage(undefined);
    try {
      const res = await adminFetch<{ form: FormListItem }>("/api/admin/forms", {
        method: "POST",
        body: JSON.stringify({ name: newName.trim(), description: newDesc.trim(), status: "draft" }),
      });
      setCreateOpen(false);
      setNewName("");
      setNewDesc("");
      setEditingInitialMode("builder");
      setEditingFormId(res.form.id);
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not create form.", error: true });
    } finally {
      setCreating(false);
    }
  }

  async function handleTogglePublish(form: FormListItem) {
    const nextStatus = form.status === "published" ? "draft" : "published";
    setBusyId(form.id);
    try {
      await adminFetch(`/api/admin/forms/${form.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      setMessage({ text: `${form.name} ${nextStatus === "published" ? "published" : "unpublished"}.` });
      await loadForms(page);
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Status update failed.", error: true });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDuplicate(form: FormListItem) {
    setBusyId(form.id);
    try {
      const res = await adminFetch<{ form: FormListItem }>(`/api/admin/forms/${form.id}/duplicate`, { method: "POST" });
      setMessage({ text: `Duplicated as "${res.form.name}".` });
      await loadForms(page);
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Duplicate failed.", error: true });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await adminFetch(`/api/admin/forms/${deleteTarget.id}`, { method: "DELETE" });
      setMessage({ text: `Deleted form "${deleteTarget.name}". Existing submissions were preserved.` });
      setDeleteTarget(null);
      await loadForms(page);
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Delete failed.", error: true });
    } finally {
      setDeleting(false);
    }
  }

  if (editingFormId !== null && view === "forms") {
    return (
      <FormBuilderWorkspace
        key={editingFormId}
        formId={editingFormId}
        initialMode={editingInitialMode}
        onBack={() => {
          setEditingFormId(null);
          if (urlEditId) router.replace("/admin/forms");
          void loadForms(page);
        }}
      />
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="cf-workspace">
      <AdminPageHeader
        title="Forms"
        description="Build forms, set rules and review submissions."
        actions={
          <div className="cf-row-actions">
            <Link href="/admin/forms" scroll={false}
              className={`cf-button ${view === "forms" ? "cf-button-primary" : ""}`}
              aria-current={view === "forms" ? "page" : undefined}
            >
              All Forms ({counts.all})
            </Link>
            <Link href="/admin/forms?view=submissions" scroll={false}
              className={`cf-button ${view === "submissions" ? "cf-button-primary" : ""}`}
              aria-current={view === "submissions" ? "page" : undefined}
            >
              Form Submissions
            </Link>
            <Link href="/admin/forms?view=email-template" scroll={false} className={"cf-button "+(view==="email-template"?"cf-button-primary":"")} aria-current={view==="email-template"?"page":undefined}>Email Template</Link>
            <button type="button" className="cf-button cf-button-primary" onClick={() => setCreateOpen(true)}>
              <AdminOutlineIcon name="plus" size={16} /> Add New Form
            </button>
          </div>
        }
      />

      {message && <AdminFeedback message={message} />}

      {view === "email-template" ? <FormEmailTemplatePanel/> : view === "submissions" ? (
        <FormSubmissionsPanel status={submissionStatus} onStatusChange={(status) => {
          const next = new URLSearchParams({ view: "submissions" });
          if (status !== "all") next.set("status", status);
          router.replace(`/admin/forms?${next}`, { scroll: false });
        }} />
      ) : (
        <section className="cf-panel cf-forms-list-panel">
          <AdminPanelHeader title="All Forms" icon="content" />
          <nav className="cf-filter-tabs" aria-label="Form status">
            {(["all", "published", "draft"] as const).map((value) => (
              <button key={value} type="button" className="cf-button cf-button-small cf-filter-tab" aria-current={statusFilter === value ? "page" : undefined}
                onClick={() => { setStatusFilter(value); setPage(1); }}>
                {value.charAt(0).toUpperCase() + value.slice(1)}<span className="cf-filter-count">{counts[value]}</span>
              </button>
            ))}
          </nav>

          <form
            className="cf-filter-fields cf-list-filters"
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              void loadForms(1);
            }}
          >
            <label className="cf-field"><span>Search</span><AdminSearchInput ariaLabel="Search forms" placeholder="Search forms by name or ID..." value={search} onChange={setSearch} /></label>
            <label className="cf-field"><span>Status</span><select className="cf-input" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
              <option value="all">All Status ({counts.all})</option>
              <option value="published">Published ({counts.published})</option>
              <option value="draft">Draft ({counts.draft})</option>
            </select></label>
            <label className="cf-field"><span>Sort by</span><select
              className="cf-input"
              value={`${sortBy}:${sortDir}`}
              onChange={(e) => {
                const [s, d] = e.target.value.split(":");
                setSortBy(s || "updated");
                setSortDir(d || "desc");
              }}
            >
              <option value="updated:desc">Recently Updated</option>
              <option value="created:desc">Newest Created</option>
              <option value="name:asc">Name A–Z</option>
            </select></label>
            <button type="submit" className="cf-button"><AdminOutlineIcon name="filter" size={16} /> Filter</button>
          </form>

          <AdminResult
            loading={loading}
            error={error}
            reload={() => void loadForms(page)}
            empty="No forms found"
            description="Select Add New Form to get started."
            icon="content"
          >
            {items.length > 0 && (
              <AdminTable
                label="Forms"
                rows={items}
                columns={[
                  {
                    title: "Form Name",
                    layout: "wide",
                    cell: (form) => (
                      <div>
                        <button
                          type="button"
                          className="cf-link-button"
                          onClick={() => {
                            setEditingInitialMode("builder");
                            setEditingFormId(form.id);
                          }}
                        >
                          {form.name}
                        </button>
                        <span className="cf-cell-meta">/forms/{form.slug}</span>
                      </div>
                    ),
                  },
                  {
                    title: "Form ID",
                    cell: (form) => <code>{form.form_uid}</code>,
                  },
                  {
                    title: "Submissions",
                    cell: (form) => (
                      <button
                        type="button"
                        className="cf-link-button"
                        onClick={() => {
                          setEditingInitialMode("submissions");
                          setEditingFormId(form.id);
                        }}
                      >
                        {form.submission_count}
                      </button>
                    ),
                  },
                  {
                    title: "Status",
                    cell: (form) => <AdminStatus value={form.status} />,
                  },
                  {
                    title: "Created",
                    cell: (form) => <span className="cf-muted">{new Date(form.created_at).toLocaleDateString()}</span>,
                  },
                  {
                    title: "Updated",
                    cell: (form) => <span className="cf-muted">{new Date(form.updated_at).toLocaleDateString()}</span>,
                  },
                  {
                    title: "Actions",
                    layout: "actions",
                    cell: (form) => (
                      <div className="cf-row-actions">
                        <button
                          type="button"
                          className="cf-button cf-button-small"
                          onClick={() => {
                            setEditingInitialMode("builder");
                            setEditingFormId(form.id);
                          }}
                        >
                          Edit
                        </button>
                        {form.status === "published" && (
                          <a
                            href={`/forms/${encodeURIComponent(form.slug)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="cf-button cf-button-small"
                          >
                            Preview
                          </a>
                        )}
                        <button
                          type="button"
                          className="cf-button cf-button-small"
                          disabled={busyId === form.id}
                          onClick={() => void handleTogglePublish(form)}
                        >
                          {form.status === "published" ? "Unpublish" : "Publish"}
                        </button>
                        <button
                          type="button"
                          className="cf-button cf-button-small"
                          disabled={busyId === form.id}
                          onClick={() => void handleDuplicate(form)}
                        >
                          Duplicate
                        </button>
                        <button
                          type="button"
                          className="cf-button cf-button-small cf-button-danger"
                          disabled={busyId === form.id}
                          onClick={() => setDeleteTarget(form)}
                        >
                          Delete
                        </button>
                      </div>
                    ),
                  },
                ]}
              />
            )}
          </AdminResult>

          {total > limit && (
            <div className="cf-panel-toolbar">
              <span className="cf-list-count">Page {page} of {totalPages} ({total} forms)</span>
              <div className="cf-row-actions">
                <button type="button" className="cf-button cf-button-small" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
                <button type="button" className="cf-button cf-button-small" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
              </div>
            </div>
          )}
        </section>
      )}

      {createOpen && (
        <div className="cf-menu-modal-backdrop" role="dialog" aria-modal="true" aria-label="Add New Form">
          <div className="cf-menu-modal" style={{ maxWidth: 480 }}>
            <header className="cf-menu-modal-header">
              <div>
                <h2>Create New Form</h2>
                <p>Enter a name to launch the drag-and-drop Form Builder.</p>
              </div>
              <button type="button" className="cf-button cf-button-small" onClick={() => setCreateOpen(false)}>Close</button>
            </header>
            <form onSubmit={handleCreateForm} className="cf-menu-modal-body cf-stack">
              <div className="cf-field">
                <label htmlFor="new-form-name">Form Name *</label>
                <input id="new-form-name" className="cf-input" placeholder="e.g. Newsletter Signup" value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus required />
              </div>
              <div className="cf-field">
                <label htmlFor="new-form-desc">Description</label>
                <textarea id="new-form-desc" className="cf-input" rows={2} value={newDesc} onChange={(e) => setNewDesc(e.target.value)} />
              </div>
              <footer className="cf-menu-modal-footer">
                <button type="button" className="cf-button" onClick={() => setCreateOpen(false)}>Cancel</button>
                <button type="submit" className="cf-button cf-button-primary" disabled={creating}>{creating ? "Creating…" : "Create & Open Builder"}</button>
              </footer>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="cf-menu-modal-backdrop" role="dialog" aria-modal="true" aria-label="Delete Form">
          <div className="cf-menu-modal" style={{ maxWidth: 440 }}>
            <header className="cf-menu-modal-header">
              <div>
                <h2>Delete Form</h2>
                <p>Existing submissions will be preserved.</p>
              </div>
              <button type="button" className="cf-button cf-button-small" onClick={() => setDeleteTarget(null)}>Close</button>
            </header>
            <div className="cf-menu-modal-body">
              <p style={{ margin: 0, fontSize: "0.9rem" }}>
                Delete <strong>{deleteTarget.name}</strong> ({deleteTarget.form_uid})? Any recorded submissions will remain available in Form Submissions.
              </p>
            </div>
            <footer className="cf-menu-modal-footer">
              <button type="button" className="cf-button" onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button type="button" className="cf-button cf-button-danger" disabled={deleting} onClick={() => void handleDelete()}>
                {deleting ? "Deleting…" : "Delete Form"}
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
