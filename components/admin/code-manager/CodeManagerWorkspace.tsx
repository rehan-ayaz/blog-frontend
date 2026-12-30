"use client";

import { useMemo, useState, type FormEvent } from "react";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import {
  AdminFeedback,
  AdminPageHeader,
  AdminPanelHeader,
  AdminResult,
  AdminStatus,
  type AdminMessage
} from "@/components/admin/AdminPage";
import { AdminSearchInput } from "@/components/admin/AdminSearchInput";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";
import { CodeEditorField } from "./CodeEditorField";
import type { CodeSnippetRow, ValidationMessage } from "./types";

type StatusFilter = "all" | "active" | "draft" | "disabled";
type SortCol = "title" | "date";
type SortDir = "asc" | "desc";

function formatPlacement(p: string) {
  if (p === "head") return "Header (Head)";
  if (p === "body_start") return "Body Start";
  return "Footer (Body End)";
}

export function CodeManagerWorkspace() {
  const snippetsRes = useAdminResource<{ items: CodeSnippetRow[]; total: number }>(
    "/api/admin/code-manager/snippets?limit=50"
  );
  const allItems = snippetsRes.data?.items ?? [];

  // List vs Full-Page Editor
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);

  // Filters, sort & pagination
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [locationFilter, setLocationFilter] = useState("all");
  const [appliedType, setAppliedType] = useState("all");
  const [appliedLocation, setAppliedLocation] = useState("all");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [{ sortBy, sortDir }, setSort] = useState<{ sortBy: SortCol; sortDir: SortDir }>({
    sortBy: "date",
    sortDir: "desc"
  });
  const [pageNum, setPageNum] = useState(1);
  const limit = 10;

  // Bulk actions & delete confirm
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkAction, setBulkAction] = useState("");
  const [bulkSaving, setBulkSaving] = useState(false);
  const [pendingRowId, setPendingRowId] = useState<number>();
  const [deleteTarget, setDeleteTarget] = useState<CodeSnippetRow | null>(null);

  // Full-Page Editor fields
  const [name, setName] = useState("");
  const [codeType, setCodeType] = useState<"html" | "css" | "js">("html");
  const [placement, setPlacement] = useState<"head" | "body_start" | "body_end">("head");
  const [status, setStatus] = useState<"active" | "draft" | "disabled">("active");
  const [codeContent, setCodeContent] = useState("");
  const [validationMessages, setValidationMessages] = useState<ValidationMessage[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<AdminMessage>();

  function openNewEditor() {
    setEditingId(null);
    setName("");
    setCodeType("html");
    setPlacement("head");
    setStatus("active");
    setCodeContent("");
    setValidationMessages([]);
    setMessage(undefined);
    setEditorOpen(true);
  }

  function openEditEditor(s: CodeSnippetRow) {
    setEditingId(s.id);
    setName(s.name);
    setCodeType(s.code_type);
    setPlacement(s.placement);
    setStatus(s.status);
    setCodeContent(s.code_content);
    setValidationMessages(s.validation_messages ?? []);
    setMessage(undefined);
    setEditorOpen(true);
  }

  async function onSubmitEditor(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(undefined);
    const payload = {
      name,
      description: "",
      code_type: codeType,
      code_content: codeContent,
      placement,
      target_scope: "public_only" as const,
      target_rules: {
        contentTypes: [],
        pageSlugs: [],
        postSlugs: [],
        categorySlugs: [],
        includePaths: [],
        excludePaths: []
      },
      loading_strategy: codeType === "js" ? ("defer" as const) : ("normal" as const),
      status
    };

    try {
      if (editingId) {
        await adminFetch(`/api/admin/code-manager/snippets/${editingId}`, {
          method: "PUT",
          body: JSON.stringify(payload)
        });
        setMessage({ text: `"${name}" updated and synced to your website.` });
      } else {
        await adminFetch("/api/admin/code-manager/snippets", {
          method: "POST",
          body: JSON.stringify(payload)
        });
        setMessage({ text: `"${name}" created and synced to your website.` });
      }
      setEditorOpen(false);
      snippetsRes.reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not save custom code.", error: true });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(s: CodeSnippetRow) {
    setPendingRowId(s.id);
    setMessage(undefined);
    const nextStatus = s.status === "active" ? "disabled" : "active";
    try {
      await adminFetch(`/api/admin/code-manager/snippets/${s.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus })
      });
      setMessage({ text: `"${s.name}" ${nextStatus === "active" ? "activated" : "disabled"}.` });
      snippetsRes.reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not update status.", error: true });
    } finally {
      setPendingRowId(undefined);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setPendingRowId(deleteTarget.id);
    try {
      await adminFetch(`/api/admin/code-manager/snippets/${deleteTarget.id}`, {
        method: "DELETE",
        body: "{}"
      });
      setMessage({ text: `"${deleteTarget.name}" deleted.` });
      setDeleteTarget(null);
      snippetsRes.reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not delete code.", error: true });
    } finally {
      setPendingRowId(undefined);
    }
  }

  async function handleBulkApply() {
    if (!bulkAction || selectedIds.length === 0) return;
    if (bulkAction === "delete" && !confirm(`Delete ${selectedIds.length} selected custom code snippets?`)) return;
    setBulkSaving(true);
    setMessage(undefined);
    try {
      for (const id of selectedIds) {
        if (bulkAction === "delete") {
          await adminFetch(`/api/admin/code-manager/snippets/${id}`, { method: "DELETE", body: "{}" });
        } else {
          await adminFetch(`/api/admin/code-manager/snippets/${id}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status: bulkAction })
          });
        }
      }
      setSelectedIds([]);
      setBulkAction("");
      setMessage({ text: "Bulk action applied." });
      snippetsRes.reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Bulk action failed.", error: true });
    } finally {
      setBulkSaving(false);
    }
  }

  const counts = useMemo(() => {
    let active = 0;
    let draft = 0;
    let disabled = 0;
    for (const item of allItems) {
      if (item.status === "active") active++;
      else if (item.status === "draft") draft++;
      else disabled++;
    }
    return { all: allItems.length, active, draft, disabled };
  }, [allItems]);

  const filteredItems = useMemo(() => {
    const q = appliedSearch.trim().toLowerCase();
    const list = allItems.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (appliedType !== "all" && item.code_type !== appliedType) return false;
      if (appliedLocation !== "all" && item.placement !== appliedLocation) return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
    return list.sort((a, b) => {
      if (sortBy === "title") {
        return sortDir === "asc" ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name);
      }
      const da = new Date(a.updated_at || a.created_at || 0).getTime();
      const db = new Date(b.updated_at || b.created_at || 0).getTime();
      return sortDir === "asc" ? da - db : db - da;
    });
  }, [allItems, statusFilter, appliedType, appliedLocation, appliedSearch, sortBy, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / limit));
  const safePage = Math.min(pageNum, totalPages);
  const visibleItems = filteredItems.slice((safePage - 1) * limit, safePage * limit);
  const allSelected = visibleItems.length > 0 && visibleItems.every((i) => selectedIds.includes(i.id));
  const actionPending = bulkSaving || pendingRowId !== undefined;

  if (editorOpen) {
    return (
      <form className="cf-workspace" onSubmit={onSubmitEditor}>
        <AdminPageHeader
          title={editingId ? "Edit Custom Code" : "New Custom Code"}
          description="Add HTML, CSS, or JavaScript code to integrate directly into your live website."
          actions={
            <>
              <button type="button" className="cf-button" onClick={() => setEditorOpen(false)}>
                <AdminOutlineIcon name="arrow-left" size={17} /> All Code
              </button>
              <button type="submit" className="cf-button cf-button-primary" disabled={saving}>
                <AdminOutlineIcon name={saving ? "refresh" : "check"} size={17} className={saving ? "cf-spinning" : undefined} />
                {saving ? "Saving…" : "Save Code"}
              </button>
            </>
          }
        />

        {message && <AdminFeedback message={message} />}

        <fieldset className="cf-editor-fields" disabled={saving}>
          <div className="cf-detail-grid">
            <div className="cf-panel-stack">
              <section className="cf-panel" aria-label="Custom code editor">
                <AdminPanelHeader title="Code Content" icon="code" />
                <div className="cf-panel-body cf-form-stack">
                  <div className="cf-field">
                    <label htmlFor="cc-title">Title</label>
                    <input
                      id="cc-title"
                      className="cf-input"
                      required
                      placeholder="e.g. Custom Header Styles or Script"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </div>
                  <div className="cf-field">
                    <label>Code</label>
                    <CodeEditorField
                      value={codeContent}
                      onChange={setCodeContent}
                      codeType={codeType}
                      validationMessages={validationMessages}
                    />
                  </div>
                </div>
              </section>
            </div>

            <div className="cf-panel-stack">
              <section className="cf-panel" aria-label="Code placement and settings">
                <AdminPanelHeader title="Placement & Status" icon="gear" />
                <div className="cf-panel-body cf-form-stack">
                  <div className="cf-field">
                    <label htmlFor="cc-type">Code Type</label>
                    <select
                      id="cc-type"
                      className="cf-input"
                      value={codeType}
                      onChange={(e) => setCodeType(e.target.value as "html" | "css" | "js")}
                    >
                      <option value="html">HTML</option>
                      <option value="css">CSS</option>
                      <option value="js">JavaScript</option>
                    </select>
                  </div>
                  <div className="cf-field">
                    <label htmlFor="cc-placement">Location</label>
                    <select
                      id="cc-placement"
                      className="cf-input"
                      value={placement}
                      onChange={(e) => setPlacement(e.target.value as "head" | "body_start" | "body_end")}
                    >
                      <option value="head">Header (Head)</option>
                      <option value="body_start">Body Start</option>
                      <option value="body_end">Footer (Body End)</option>
                    </select>
                  </div>
                  <div className="cf-field">
                    <label htmlFor="cc-status">Status</label>
                    <select
                      id="cc-status"
                      className="cf-input"
                      value={status}
                      onChange={(e) => setStatus(e.target.value as "active" | "draft" | "disabled")}
                    >
                      <option value="active">Active</option>
                      <option value="draft">Draft</option>
                      <option value="disabled">Disabled</option>
                    </select>
                  </div>
                </div>
              </section>
            </div>
          </div>
        </fieldset>
      </form>
    );
  }

  return (
    <div className="cf-workspace">
      <AdminPageHeader
        title="Custom Code"
        description="Manage custom HTML, CSS, and JavaScript integrated into your website."
        actions={
          <button type="button" className="cf-button cf-button-primary" onClick={openNewEditor}>
            <AdminOutlineIcon name="plus" size={17} /> New Code
          </button>
        }
      />

      {message && <AdminFeedback message={message} />}

      <section className="cf-panel cf-posts-panel cf-code-library" aria-label="Code library" aria-busy={snippetsRes.loading}>
        <AdminPanelHeader title="Code Library" icon="code" />

        <div className="cf-post-filters" data-open="true">
          <nav className="cf-filter-tabs" aria-label="Code status">
            {(
              [
                { key: "all", label: "All", count: counts.all },
                { key: "active", label: "Active", count: counts.active },
                { key: "draft", label: "Draft", count: counts.draft },
                { key: "disabled", label: "Disabled", count: counts.disabled }
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                className="cf-button cf-button-small cf-filter-tab"
                aria-current={statusFilter === tab.key ? "page" : undefined}
                onClick={() => {
                  setStatusFilter(tab.key);
                  setPageNum(1);
                }}
              >
                {tab.label}<span className="cf-filter-count">{tab.count}</span>
              </button>
            ))}
          </nav>

          <form
            className="cf-filter-fields cf-list-filters"
            onSubmit={(e) => {
              e.preventDefault();
              setAppliedSearch(search);
              setAppliedType(typeFilter);
              setAppliedLocation(locationFilter);
              setPageNum(1);
            }}
          >
            <div className="cf-field cf-post-search">
              <label htmlFor="cc-search">Search</label>
              <AdminSearchInput id="cc-search" placeholder="Search custom code…" value={search} onChange={setSearch} />
            </div>
            <div className="cf-field">
              <label htmlFor="cc-filter-type">Type</label>
              <select id="cc-filter-type" className="cf-input" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                <option value="all">All</option>
                <option value="html">HTML</option>
                <option value="css">CSS</option>
                <option value="js">JavaScript</option>
              </select>
            </div>
            <div className="cf-field">
              <label htmlFor="cc-filter-loc">Location</label>
              <select id="cc-filter-loc" className="cf-input" value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)}>
                <option value="all">All Locations</option>
                <option value="head">Header (Head)</option>
                <option value="body_start">Body Start</option>
                <option value="body_end">Footer (Body End)</option>
              </select>
            </div>
            <button type="submit" className="cf-button" disabled={snippetsRes.loading || actionPending}>
              <AdminOutlineIcon name="filter" size={16} /> Filter
            </button>
          </form>
        </div>

        <div className="cf-panel-toolbar">
          <label className="cf-check">
            <input
              type="checkbox"
              className="cf-check-input"
              aria-label="Select all snippets on this page"
              checked={allSelected}
              disabled={!visibleItems.length || snippetsRes.loading || actionPending}
              onChange={(e) => setSelectedIds(e.target.checked ? visibleItems.map((i) => i.id) : [])}
            />
            {selectedIds.length ? `${selectedIds.length} selected` : "Select All"}
          </label>
          <div className="cf-bulk-actions">
            <select
              aria-label="Bulk actions"
              className="cf-input"
              value={bulkAction}
              disabled={snippetsRes.loading || actionPending}
              onChange={(e) => setBulkAction(e.target.value)}
            >
              <option value="">Bulk Actions</option>
              <option value="active">Activate</option>
              <option value="disabled">Disable</option>
              <option value="draft">Move to Draft</option>
              <option value="delete">Delete</option>
            </select>
            <button
              type="button"
              className="cf-button"
              disabled={!bulkAction || selectedIds.length === 0 || snippetsRes.loading || actionPending}
              onClick={() => void handleBulkApply()}
            >
              {bulkSaving ? "Applying…" : "Apply"}
            </button>
          </div>
        </div>

        <AdminResult {...snippetsRes} empty="No custom code found" description="Click New Code to add HTML, CSS, or JavaScript for your website." icon="code">
          {visibleItems.length > 0 && (
            <div className="cf-table-frame">
              <table className="cf-data-table cf-posts-table cf-custom-code-table" role="table" aria-label="Custom Code">
                <thead>
                  <tr>
                    <th scope="col" className="cf-post-select"><span className="cf-visually-hidden">Selected</span></th>
                    <th scope="col">
                      <button
                        type="button"
                        className="cf-table-sort"
                        onClick={() => setSort((s) => ({ sortBy: "title", sortDir: s.sortBy === "title" && s.sortDir === "asc" ? "desc" : "asc" }))}
                      >
                        Title <AdminOutlineIcon name={sortBy === "title" ? (sortDir === "asc" ? "arrow-up" : "arrow-down") : "sort"} size={14} />
                      </button>
                    </th>
                    <th scope="col">Type</th>
                    <th scope="col">Location</th>
                    <th scope="col">
                      <select
                        aria-label="Filter by status"
                        className="cf-input cf-status-col-select"
                        value={statusFilter}
                        onChange={(e) => {
                          setStatusFilter(e.target.value as StatusFilter);
                          setPageNum(1);
                        }}
                      >
                        <option value="all">All</option>
                        <option value="active">Active</option>
                        <option value="draft">Draft</option>
                        <option value="disabled">Disabled</option>
                      </select>
                    </th>
                    <th scope="col">
                      <button
                        type="button"
                        className="cf-table-sort"
                        onClick={() => setSort((s) => ({ sortBy: "date", sortDir: s.sortBy === "date" && s.sortDir === "desc" ? "asc" : "desc" }))}
                      >
                        Date <AdminOutlineIcon name={sortBy === "date" ? (sortDir === "asc" ? "arrow-up" : "arrow-down") : "sort"} size={14} />
                      </button>
                    </th>
                    <th scope="col" data-layout="actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleItems.map((s) => {
                    const isSelected = selectedIds.includes(s.id);
                    const dateVal = s.updated_at || s.created_at;
                    return (
                      <tr key={s.id} data-selected={isSelected}>
                        <td className="cf-post-select">
                          <input
                            type="checkbox"
                            className="cf-check-input"
                            aria-label={`Select ${s.name}`}
                            checked={isSelected}
                            disabled={actionPending}
                            onChange={(e) =>
                              setSelectedIds((prev) => (e.target.checked ? [...prev, s.id] : prev.filter((x) => x !== s.id)))
                            }
                          />
                        </td>
                        <td className="cf-post-name" data-layout="wide">
                          <button type="button" className="cf-link-button cf-post-title" onClick={() => openEditEditor(s)}>
                            {s.name}
                          </button>
                        </td>
                        <td data-label="Type"><code>{s.code_type.toUpperCase()}</code></td>
                        <td data-label="Location"><span className="cf-post-value">{formatPlacement(s.placement)}</span></td>
                        <td data-label="Status"><AdminStatus value={s.status} /></td>
                        <td data-label="Date">
                          {dateVal ? (
                            <time className="cf-cell-date cf-post-value" dateTime={dateVal}>
                              {new Date(dateVal).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}
                            </time>
                          ) : "—"}
                        </td>
                        <td data-label="Actions" data-layout="actions">
                          <div className="cf-actions cf-code-actions">
                            <button type="button" className="cf-button" title="Edit" onClick={() => openEditEditor(s)}>
                              <AdminOutlineIcon name="edit" size={16} /><span className="cf-code-action-label">Edit</span>
                            </button>
                            <button
                              type="button"
                              className="cf-button"
                              disabled={actionPending}
                              title={s.status === "active" ? "Disable" : "Activate"} onClick={() => void handleToggle(s)}
                            >
                              <AdminOutlineIcon name="zap" size={16} />
                              <span className="cf-code-action-label">{s.status === "active" ? "Disable" : "Activate"}</span>
                            </button>
                            <button
                              type="button"
                              className="cf-button cf-button-danger"
                              disabled={actionPending}
                              title="Delete" onClick={() => setDeleteTarget(s)}
                            >
                              <AdminOutlineIcon name="trash" size={16} /><span className="cf-code-action-label">Delete</span>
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

        <div className="cf-panel-toolbar">
          <p className="cf-list-count">{filteredItems.length} {filteredItems.length === 1 ? "snippet" : "snippets"}</p>
          <nav className="cf-pagination cf-code-pagination" aria-label="Code library pagination">
            <button type="button" className="cf-button cf-button-small" disabled={safePage <= 1} onClick={() => setPageNum((p) => Math.max(1, p - 1))}>
              <AdminOutlineIcon name="arrow-left" size={14} /> Previous
            </button>
            <span className="cf-list-count" aria-live="polite">Page {safePage} of {totalPages}</span>
            <button type="button" className="cf-button cf-button-small" disabled={safePage >= totalPages} onClick={() => setPageNum((p) => Math.min(totalPages, p + 1))}>
              Next <AdminOutlineIcon name="arrow-right" size={14} />
            </button>
          </nav>
        </div>
      </section>

      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="cf-modal-backdrop"
          onClick={() => setDeleteTarget(null)}
        >
          <div className="cf-modal-panel" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <AdminPanelHeader title="Delete Custom Code" icon="trash" />
            <div className="cf-panel-body">
              <p className="mb-4 mt-0" style={{ lineHeight: 1.55 }}>
                Delete <strong>{deleteTarget.name}</strong>? It will immediately stop loading on your website.
              </p>
              <div className="cf-actions-row">
                <button type="button" className="cf-button" onClick={() => setDeleteTarget(null)}>
                  Cancel
                </button>
                <button type="button" className="cf-button cf-button-danger" onClick={() => void confirmDelete()}>
                  Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
