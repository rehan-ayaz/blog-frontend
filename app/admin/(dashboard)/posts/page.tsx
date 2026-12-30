"use client";

import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, AdminStatus, type AdminMessage } from "@/components/admin/AdminPage";
import { AdminSeoScore } from "@/components/admin/AdminSeoScore";
import { AdminSearchInput } from "@/components/admin/AdminSearchInput";
import { MonthPicker } from "@/components/admin/MonthPicker";
import { useAdminRole } from "@/components/admin/AdminShell";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";

interface AdminPost {
  id: number;
  title: string;
  slug: string;
  status: string;
  category_id: number | null;
  category_name: string | null;
  author_name: string | null;
  tags: string[];
  seo_score?: number | null;
  seo_score_unavailable?: string;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

interface StatusCounts {
  all: number;
  published: number;
  draft: number;
  pending: number;
  scheduled: number;
  trash: number;
}

interface CategoryOption {
  id: number;
  name: string;
}

type SortColumn = "date" | "title" | "author";
type SortDirection = "asc" | "desc";

export default function AdminPostsPage() {
  const router = useRouter();
  const sp = useSearchParams();
  const status = sp.get("status") || "all";
  const urlSearch = sp.get("search") || "";

  const [items, setItems] = useState<AdminPost[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const limit = 10;
  const [counts, setCounts] = useState<StatusCounts>({
    all: 0,
    published: 0,
    draft: 0,
    pending: 0,
    scheduled: 0,
    trash: 0
  });
  const categoryList = useAdminResource<{ items: CategoryOption[] }>("/api/categories");
  const categories = categoryList.data?.items ?? [];
  const manageAll = ["admin", "editor"].includes(useAdminRole() ?? "");

  const [search, setSearch] = useState(urlSearch);
  const [categoryId, setCategoryId] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [{ sortBy, sortDir }, setSort] = useState<{ sortBy: SortColumn; sortDir: SortDirection }>({ sortBy: "date", sortDir: "desc" });

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkAction, setBulkAction] = useState("");
  const [bulkSaving, setBulkSaving] = useState(false);
  const [pendingRowId, setPendingRowId] = useState<number>();
  const [clearingPostId, setClearingPostId] = useState<number>();

  const [quickEditId, setQuickEditId] = useState<number | null>(null);
  const [qeTitle, setQeTitle] = useState("");
  const [qeSlug, setQeSlug] = useState("");
  const [qeCategoryId, setQeCategoryId] = useState<string>("");
  const [qeTags, setQeTags] = useState("");
  const [qeStatus, setQeStatus] = useState("draft");
  const [qeSaving, setQeSaving] = useState(false);

  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterToggle = useRef<HTMLButtonElement>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState<AdminMessage>();
  const latestRequest = useRef(0);

  async function load(targetPage = page, searchQuery = search) {
    const request = ++latestRequest.current;
    setLoading(true);
    setLoadError("");
    try {
      const qs = new URLSearchParams({
        status,
        page: String(targetPage),
        limit: String(limit),
        sort: sortBy,
        dir: sortDir
      });
      if (searchQuery.trim()) qs.set("search", searchQuery.trim());
      if (categoryId) qs.set("category_id", categoryId);
      if (dateFilter) qs.set("date", dateFilter);

      const res = await adminFetch<{
        items: AdminPost[];
        total: number;
        page: number;
        counts?: StatusCounts;
      }>(`/api/admin/posts?${qs.toString()}`);

      if (request !== latestRequest.current) return;
      setItems(res.items);
      setTotal(res.total);
      if (res.counts) setCounts(res.counts);
      setSelectedIds([]);
    } catch (err) {
      if (request === latestRequest.current) setLoadError(err instanceof Error ? err.message : "Failed to load posts.");
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }

  useEffect(() => {
    setSearch(urlSearch);
    setPage(1);
    void load(1, urlSearch);
  }, [status, sortBy, sortDir, urlSearch]);

  function toggleSort(column: SortColumn) {
    setSort({ sortBy: column, sortDir: sortBy === column && sortDir === "asc" ? "desc" : "asc" });
  }

  function toggleSelectAll(checked: boolean) {
    setSelectedIds(checked ? items.map((p) => p.id) : []);
  }

  function toggleSelectOne(id: number, checked: boolean) {
    setSelectedIds((prev) => (checked ? [...new Set([...prev, id])] : prev.filter((x) => x !== id)));
  }

  async function handleBulkApply() {
    if (!bulkAction || selectedIds.length === 0) return;
    if (bulkAction === "delete" && !confirm(`Permanently delete ${selectedIds.length} selected post(s)?`)) {
      return;
    }
    if (bulkAction === "trash" && !confirm(`Move ${selectedIds.length} selected post(s) to Trash?`)) {
      return;
    }
    setMessage(undefined);
    setBulkSaving(true);
    try {
      await adminFetch("/api/admin/posts/bulk", {
        method: "POST",
        body: JSON.stringify({ ids: selectedIds, action: bulkAction })
      });
      setBulkAction("");
      setMessage({ text: "Bulk action applied." });
      await load(page);
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Bulk action failed.", error: true });
    } finally {
      setBulkSaving(false);
    }
  }

  function openQuickEdit(p: AdminPost) {
    setQuickEditId(p.id);
    setQeTitle(p.title);
    setQeSlug(p.slug);
    setQeCategoryId(p.category_id ? String(p.category_id) : "");
    setQeTags((p.tags || []).join(", "));
    setQeStatus(p.status);
  }

  async function handleQuickEditSave(e: FormEvent) {
    e.preventDefault();
    if (!quickEditId) return;
    setQeSaving(true);
    setMessage(undefined);
    try {
      const tagsArray = qeTags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      await adminFetch(`/api/admin/posts/${quickEditId}/quick-edit`, {
        method: "PATCH",
        body: JSON.stringify({
          title: qeTitle.trim(),
          slug: qeSlug.trim(),
          category_id: qeCategoryId ? Number(qeCategoryId) : null,
          status: qeStatus,
          tags: tagsArray
        })
      });
      setQuickEditId(null);
      setMessage({ text: "Post updated." });
      await load(page);
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Quick Edit failed.", error: true });
    } finally {
      setQeSaving(false);
    }
  }

  async function handleDuplicate(p: AdminPost) {
    setMessage(undefined);
    setPendingRowId(p.id);
    try {
      await adminFetch(`/api/admin/posts/${p.id}/duplicate`, { method: "POST" });
      setMessage({ text: `Duplicated "${p.title}" as draft.` });
      await load(page);
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not duplicate post.", error: true });
    } finally {
      setPendingRowId(undefined);
    }
  }

  async function handleTrash(p: AdminPost) {
    const deleting = p.status === "trash";
    if (!confirm(deleting ? `Permanently delete "${p.title}"?` : `Move "${p.title}" to Trash?`)) return;
    setMessage(undefined);
    setPendingRowId(p.id);
    try {
      await adminFetch(deleting ? `/api/admin/posts/${p.id}` : `/api/admin/posts/${p.id}/quick-edit`, deleting
        ? { method: "DELETE" }
        : { method: "PATCH", body: JSON.stringify({ status: "trash" }) });
      setMessage({ text: deleting ? "Post permanently deleted." : `"${p.title}" moved to Trash.` });
      await load(page);
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not update the post.", error: true });
    } finally {
      setPendingRowId(undefined);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));
  const allSelected = items.length > 0 && selectedIds.length === items.length;

  const statusTabs: Array<{ key: string; label: string; count: number }> = [
    { key: "all", label: "All", count: counts.all },
    { key: "published", label: "Published", count: counts.published },
    { key: "draft", label: "Draft", count: counts.draft },
    { key: "pending", label: "Pending", count: counts.pending },
    { key: "scheduled", label: "Scheduled", count: counts.scheduled },
    { key: "trash", label: "Trash", count: counts.trash }
  ];

  function sortHeader(column: SortColumn, label: string) {
    const active = sortBy === column;
    const icon = active ? (sortDir === "asc" ? "arrow-up" : "arrow-down") : "sort";
    return (
      <th scope="col" role="columnheader" aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : undefined}>
        <button type="button" className="cf-table-sort" onClick={() => toggleSort(column)}>
          {label}<AdminOutlineIcon name={icon} size={14} />
        </button>
      </th>
    );
  }

  async function clearPostCache(post: AdminPost) {
    setMessage(undefined);
    setClearingPostId(post.id);
    try {
      await adminFetch("/api/admin/cache/clear", {
        method: "POST",
        body: JSON.stringify({ scope: "post", slug: post.slug })
      });
      setMessage({ text: "Post cache cleared." });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not clear the post cache.", error: true });
    } finally {
      setClearingPostId(undefined);
    }
  }

  const actionPending = bulkSaving || qeSaving || pendingRowId !== undefined || clearingPostId !== undefined;
  const activeStatus = statusTabs.find((tab) => tab.key === status)?.label ?? "All";

  function closeFilters() {
    setFiltersOpen(false);
    if (filterToggle.current?.getClientRects().length) filterToggle.current.focus();
  }

  return (
    <div className="cf-workspace">
      <AdminPageHeader title="Posts" description="Find, edit and publish posts."
        actions={<Link href="/admin/post-editor" className="cf-button cf-button-primary">
          <AdminOutlineIcon name="plus" size={17} /> New Post
        </Link>} />
      {message && <AdminFeedback message={message} />}

      <section className="cf-panel cf-posts-panel" aria-label="Post library" aria-busy={loading}>
        <AdminPanelHeader title="Post Library" icon="content" />
        <div className="cf-post-filter-bar">
          <button type="button" className="cf-button" ref={filterToggle} aria-expanded={filtersOpen} aria-controls="post-filters"
            onClick={() => setFiltersOpen((open) => !open)}>
            <AdminOutlineIcon name="filter" size={16} /> Filters <AdminOutlineIcon name="chevron-down" size={14} className="cf-filter-chevron" />
          </button>
          <span className="cf-list-count">{activeStatus} posts</span>
        </div>
        <div className="cf-post-filters" id="post-filters" data-open={filtersOpen} onKeyDown={(event) => { if (event.key === "Escape" && filtersOpen) closeFilters(); }}>
          <nav className="cf-filter-tabs" aria-label="Post status">
            {statusTabs.map((tab) => (
              <Link key={tab.key} href={"/admin/posts?status=" + tab.key} replace scroll={false}
                className="cf-button cf-button-small cf-filter-tab" aria-current={status === tab.key ? "page" : undefined} onClick={closeFilters}>
                {tab.label}<span className="cf-filter-count">{tab.count}</span>
              </Link>
            ))}
          </nav>

          <form className="cf-filter-fields" onSubmit={(event) => { event.preventDefault(); setPage(1); closeFilters(); void load(1); }}>
            <div className="cf-field cf-post-search">
              <label htmlFor="posts-search">Search</label>
              <AdminSearchInput id="posts-search" placeholder="Search posts…" value={search} onChange={setSearch} />
            </div>
            <div className="cf-field">
              <label htmlFor="posts-category">Category</label>
              <select id="posts-category" className="cf-input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">All</option>
                {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
              </select>
            </div>
            <div className="cf-field">
              <label htmlFor="posts-month">Month</label>
              <MonthPicker id="posts-month" value={dateFilter} onChange={setDateFilter} />
            </div>
            <div className="cf-field cf-mobile-sort">
              <label htmlFor="posts-sort">Sort</label>
              <select id="posts-sort" className="cf-input" value={sortBy + ":" + sortDir} onChange={(e) => {
                const [column, direction] = e.target.value.split(":") as [SortColumn, SortDirection];
                setSort({ sortBy: column, sortDir: direction });
              }}>
                <option value="date:desc">Newest first</option>
                <option value="date:asc">Oldest first</option>
                <option value="title:asc">Title A–Z</option>
                <option value="title:desc">Title Z–A</option>
                <option value="author:asc">Author A–Z</option>
                <option value="author:desc">Author Z–A</option>
              </select>
            </div>
            <button type="submit" className="cf-button" disabled={loading || actionPending}><AdminOutlineIcon name="filter" size={16} /> Filter</button>
          </form>
        </div>

        {manageAll && <div className="cf-panel-toolbar">
          <label className="cf-check">
            <input type="checkbox" className="cf-check-input" aria-label="Select all posts on this page" checked={allSelected}
              disabled={!items.length || loading || Boolean(loadError) || actionPending} onChange={(e) => toggleSelectAll(e.target.checked)} />
            {selectedIds.length ? selectedIds.length + " selected" : "Select All"}
          </label>
          <div className="cf-bulk-actions">
            <select aria-label="Bulk actions" className="cf-input" value={bulkAction} disabled={loading || actionPending} onChange={(e) => setBulkAction(e.target.value)}>
              <option value="">Bulk Actions</option>
              <option value="publish">Publish</option>
              <option value="draft">Move to Draft</option>
              {status === "trash" ? (
                <><option value="restore">Restore</option><option value="delete">Delete Permanently</option></>
              ) : <option value="trash">Move to Trash</option>}
            </select>
            <button type="button" className="cf-button" disabled={!bulkAction || selectedIds.length === 0 || loading || Boolean(loadError) || actionPending} onClick={handleBulkApply}>
              {bulkSaving ? "Applying…" : "Apply"}
            </button>
          </div>
        </div>}

        <AdminResult loading={loading} error={loadError} reload={() => load(page)} empty="No posts found" description="Change the search or filters and try again." icon="content">
          {items.length > 0 && (
            <div className="cf-table-frame">
              <table className="cf-data-table cf-posts-table cf-seo-list cf-seo-list-posts" role="table" aria-label="Posts">
                <thead role="rowgroup">
                  <tr role="row">
                    {manageAll && <th scope="col" role="columnheader" className="cf-post-select"><span className="cf-visually-hidden">Selected</span></th>}
                    {sortHeader("title", "Title")}
                    {sortHeader("author", "Author")}
                    <th scope="col" role="columnheader">Category</th>
                    <th scope="col" role="columnheader">Tags</th>
                    <th scope="col" role="columnheader" className="cf-post-status-col">
                      <select
                        aria-label="Filter by status"
                        className="cf-input cf-status-col-select"
                        value={["all", "published", "draft", "pending", "scheduled"].includes(status) ? status : "all"}
                        onChange={(e) => {
                          setPage(1);
                          router.replace("/admin/posts?status=" + e.target.value, { scroll: false });
                        }}
                      >
                        <option value="all">All</option>
                        <option value="published">Published</option>
                        <option value="draft">Draft</option>
                        <option value="pending">Pending</option>
                        <option value="scheduled">Scheduled</option>
                      </select>
                    </th>
                    {sortHeader("date", "Date")}
                    <th scope="col" role="columnheader" className="cf-score-col">SEO Score</th>
                    <th scope="col" role="columnheader" data-layout="actions">Actions</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {items.map((post) => {
                    const isSelected = selectedIds.includes(post.id);
                    const editorHref = "/admin/post-editor?id=" + post.id;
                    const date = post.status === "published" ? post.published_at ?? post.updated_at : post.updated_at;
                    const isQuickEdit = quickEditId === post.id;
                    return (
                      <Fragment key={post.id}>
                        <tr role="row" data-selected={isSelected}>
                          {manageAll && <td role="cell" className="cf-post-select">
                            <input type="checkbox" className="cf-check-input" aria-label={"Select " + post.title} checked={isSelected} disabled={actionPending}
                              onChange={(e) => toggleSelectOne(post.id, e.target.checked)} />
                          </td>}
                          <td role="cell" className="cf-post-name" data-layout="wide">
                            <div className="cf-post-summary">
                              <Link href={editorHref} className="cf-post-title" title={post.title}>{post.title}</Link>
                            </div>
                          </td>
                          <td role="cell" data-label="Author"><span className="cf-post-value" title={post.author_name ?? undefined}>{post.author_name || "—"}</span></td>
                          <td role="cell" data-label="Category"><span className="cf-post-value" title={post.category_name ?? undefined}>{post.category_name || "Uncategorized"}</span></td>
                          <td role="cell" data-label="Tags"><span className="cf-post-value" title={post.tags?.join(", ")}>{post.tags?.length ? post.tags.join(", ") : "—"}</span></td>
                          <td role="cell" data-label="Status">
                            <AdminStatus value={post.status} label={post.status === "pending" ? "Pending review" : undefined} />
                          </td>
                          <td role="cell" data-label="Date">
                            <time className="cf-cell-date cf-post-value" title={post.status === "published" ? "Published" : "Last modified"} dateTime={date}>{new Date(date).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}</time>
                          </td>
                          <td role="cell" data-label="SEO Score"><AdminSeoScore score={post.seo_score} unavailable={post.seo_score_unavailable} /></td>
                          <td role="cell" data-label="Actions" data-layout="actions">
                            <div className="cf-actions cf-post-buttons">
                              <Link href={editorHref} className="cf-button" title="Edit" aria-label={"Edit " + post.title}>
                                <AdminOutlineIcon name="edit" size={16} /><span className="cf-post-action-label">Edit</span>
                              </Link>
                              {manageAll && <><button type="button" className="cf-button" title="Quick Edit" aria-label={"Quick Edit " + post.title}
                                aria-expanded={isQuickEdit} disabled={actionPending} onClick={() => openQuickEdit(post)}>
                                <AdminOutlineIcon name="zap" size={16} /><span className="cf-post-action-label">Quick Edit</span>
                              </button>
                              <button type="button" className="cf-button" title="Duplicate" aria-label={"Duplicate " + post.title}
                                disabled={actionPending} onClick={() => void handleDuplicate(post)}>
                                <AdminOutlineIcon name="plus" size={16} /><span className="cf-post-action-label">Duplicate</span>
                              </button>
                              <button type="button" className="cf-button cf-button-danger" title={post.status === "trash" ? "Delete" : "Trash"}
                                aria-label={(post.status === "trash" ? "Delete " : "Trash ") + post.title} disabled={actionPending} onClick={() => handleTrash(post)}>
                                <AdminOutlineIcon name={pendingRowId === post.id ? "refresh" : "trash"} size={16} className={pendingRowId === post.id ? "cf-spinning" : undefined} />
                                <span className="cf-post-action-label">{post.status === "trash" ? "Delete" : "Trash"}</span>
                              </button></>}
                              {manageAll && post.status === "published" && (
                                <button type="button" className="cf-button" title="Clear post cache"
                                  aria-label={"Clear cache for " + post.title} disabled={actionPending} onClick={() => void clearPostCache(post)}>
                                  <AdminOutlineIcon name="refresh" size={16} className={clearingPostId === post.id ? "cf-spinning" : undefined} />
                                  <span className="cf-post-action-label">Clear cache</span>
                                </button>
                              )}
                              {post.status === "published" && (
                                <a href={"/blog/" + encodeURIComponent(post.slug)} target="_blank" rel="noopener noreferrer" className="cf-button"
                                  title="View post" aria-label={"View " + post.title + " in a new tab"}>
                                  <AdminOutlineIcon name="external" size={16} /><span className="cf-post-action-label">View</span>
                                </a>
                              )}
                            </div>
                          </td>
                        </tr>

                        {isQuickEdit && (
                          <tr role="row" className="cf-quick-edit-row">
                            <td role="cell" colSpan={manageAll ? 9 : 8} className="cf-quick-edit-cell">
                              <form className="cf-quick-form" aria-label={"Quick Edit " + post.title} onSubmit={handleQuickEditSave}>
                                <fieldset className="cf-form-stack" disabled={qeSaving}>
                                  <h3>Quick Edit</h3>
                                  <div className="cf-field-grid">
                                    <div className="cf-field">
                                      <label htmlFor="quick-title">Title</label>
                                      <input id="quick-title" className="cf-input" value={qeTitle} onChange={(e) => setQeTitle(e.target.value)} required />
                                    </div>
                                    <div className="cf-field">
                                      <label htmlFor="quick-slug">Slug</label>
                                      <input id="quick-slug" className="cf-input" value={qeSlug} onChange={(e) => setQeSlug(e.target.value)} required />
                                    </div>
                                    <div className="cf-field">
                                      <label htmlFor="quick-category">Category</label>
                                      <select id="quick-category" className="cf-input" value={qeCategoryId} disabled={categoryList.loading || Boolean(categoryList.error)} onChange={(e) => setQeCategoryId(e.target.value)}>
                                        <option value="">Uncategorized</option>
                                        {qeCategoryId && !categories.some((category) => String(category.id) === qeCategoryId) && <option value={qeCategoryId}>Current category</option>}
                                        {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                                      </select>
                                    </div>
                                    <div className="cf-field">
                                      <label htmlFor="quick-status">Status</label>
                                      <select id="quick-status" className="cf-input" value={qeStatus} onChange={(e) => setQeStatus(e.target.value)}>
                                        <option value="published">Published</option>
                                        <option value="draft">Draft</option>
                                        <option value="pending">Pending review</option>
                                        <option value="scheduled">Scheduled</option>
                                        <option value="archived">Archived</option>
                                        {post.status === "trash" && <option value="trash">Trash</option>}
                                      </select>
                                    </div>
                                    <div className="cf-field">
                                      <label htmlFor="quick-tags">Tags</label>
                                      <input id="quick-tags" className="cf-input" value={qeTags} onChange={(e) => setQeTags(e.target.value)} placeholder="Separate tags with commas" />
                                    </div>
                                  </div>
                                  <div className="cf-actions">
                                    <button type="button" className="cf-button" onClick={() => setQuickEditId(null)}>Cancel</button>
                                    <button type="submit" className="cf-button cf-button-primary"><AdminOutlineIcon name="check" size={17} /> {qeSaving ? "Saving…" : "Update Post"}</button>
                                  </div>
                                </fieldset>
                              </form>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </AdminResult>

        <div className="cf-panel-toolbar">
          <span className="cf-list-count">{total} {total === 1 ? "post" : "posts"}</span>
          <div className="cf-actions" aria-label="Post pagination">
            <button type="button" className="cf-button cf-button-small" disabled={page <= 1 || loading || actionPending} onClick={() => { setPage(page - 1); void load(page - 1); }}>
              <AdminOutlineIcon name="arrow-left" size={15} /> Previous
            </button>
            <span className="cf-pagination">Page {page} of {totalPages}</span>
            <button type="button" className="cf-button cf-button-small" disabled={page >= totalPages || loading || actionPending} onClick={() => { setPage(page + 1); void load(page + 1); }}>
              Next <AdminOutlineIcon name="arrow-right" size={15} />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
