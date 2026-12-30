"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, AdminStatus, AdminTable, type AdminMessage } from "@/components/admin/AdminPage";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";
import { refreshNotificationCounts } from "@/lib/admin-notifications";

interface CommentRow {
  id: number;
  author_name: string;
  author_email: string;
  content: string;
  status: string;
  post_title: string | null;
  post_id: number | null;
  created_at: string;
}

const commentFilters = [
  { value: "all", label: "All Comments" },
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "spam", label: "Spam" },
  { value: "trash", label: "Trash" }
] as const;

export default function AdminCommentsPage() {
  const query = useSearchParams().get("status");
  const status = commentFilters.find((filter) => filter.value === query)?.value ?? "all";
  const comments = useAdminResource<{ items: CommentRow[] }>(`/api/admin/comments?status=${status}`);
  const items = comments.data?.items ?? [];
  const [pending, setPending] = useState<number>();
  const [message, setMessage] = useState<AdminMessage>();
  const [commentsEnabled, setCommentsEnabled] = useState(true);
  const [replyTargetId, setReplyTargetId] = useState<number | null>(null);
  const [replyContent, setReplyContent] = useState("");
  const [selection, setSelection] = useState<number[]>([]);
  const [bulkAction, setBulkAction] = useState("");
  const [bulkSaving, setBulkSaving] = useState(false);
  const selected = selection.filter(id => items.some(item => item.id === id));
  const busy = pending !== undefined || bulkSaving;
  useEffect(() => { setSelection([]); setBulkAction(""); setReplyTargetId(null); }, [status]);

  useEffect(() => {
    void (async () => {
      try {
        const res = await adminFetch<{ enabled: boolean }>("/api/admin/comments/settings");
        setCommentsEnabled(res.enabled);
      } catch {
        // Keep the current setting if the request fails.
      }
    })();
  }, []);

  async function toggleGlobalComments() {
    const next = !commentsEnabled;
    try {
      await adminFetch("/api/admin/comments/settings", {
        method: "PUT",
        body: JSON.stringify({ enabled: next })
      });
      setCommentsEnabled(next);
      setMessage({ text: next ? "Comments enabled site-wide." : "Comments disabled site-wide." });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not update comment settings.", error: true });
    }
  }

  async function submitReply(id: number) {
    if (!replyContent.trim()) return;
    setPending(id);
    try {
      await adminFetch(`/api/admin/comments/${id}/reply`, {
        method: "POST",
        body: JSON.stringify({ content: replyContent })
      });
      setMessage({ text: "Reply posted and approved." });
      setReplyTargetId(null);
      setReplyContent("");
      comments.reload();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not post reply.", error: true });
    } finally {
      setPending(undefined);
    }
  }

  async function applyBulk() {
    if (!selected.length || !bulkAction || busy) return;
    setBulkSaving(true);
    setMessage(undefined);
    try {
      const result = await adminFetch<{ changed: number }>("/api/admin/comments/bulk", {
        method: "POST", body: JSON.stringify({ ids: selected, action: bulkAction })
      });
      setSelection([]);
      setBulkAction("");
      setReplyTargetId(null);
      setMessage({ text: "Updated " + result.changed + " comment(s)." });
      refreshNotificationCounts();
      comments.reload();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Bulk moderation failed.", error: true });
    } finally { setBulkSaving(false); }
  }

  async function moderate(id: number, action: "approved" | "pending" | "spam" | "delete" | "restore") {
    setPending(id);
    setMessage(undefined);
    try {
      await adminFetch(`/api/admin/comments/${id}${action === "restore" ? "/restore" : ""}`, action === "delete"
        ? { method: "DELETE" }
        : action === "restore" ? { method: "POST" }
        : { method: "PATCH", body: JSON.stringify({ status: action }) });
      setSelection(current => current.filter(item => item !== id));
      setReplyTargetId(null);
      refreshNotificationCounts();
      setMessage({
        text:
          action === "restore" ? "Comment restored." :
          action === "delete"
            ? "Comment moved to Trash."
            : action === "spam"
              ? "Comment marked as spam."
              : action === "pending"
                ? "Comment rejected / moved to pending."
                : "Comment approved."
      });
      comments.reload();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not update the comment.", error: true });
    } finally {
      setPending(undefined);
    }
  }

  return (
    <div className="cf-workspace">
      <AdminPageHeader
        title="Comments"
        description="Review reader comments, reply, moderate spam, and enable or disable comments site-wide."
        actions={
          <button type="button" className={`cf-button ${commentsEnabled ? "" : "cf-button-primary"}`} onClick={toggleGlobalComments}>
            {commentsEnabled ? "Disable Comments" : "Enable Comments"}
          </button>
        }
      />
      {message && <AdminFeedback message={message} />}
      <section className="cf-panel" aria-label="Comment moderation" aria-busy={comments.loading}>
        <AdminPanelHeader title="Moderation Queue" icon="engagement" />
        <nav className="cf-filter-tabs" aria-label="Comment status">
          {commentFilters.map(({ value, label }) => (
            <Link key={value} href={`/admin/comments?status=${value}`} scroll={false} className="cf-button cf-button-small cf-filter-tab" aria-current={status === value ? "page" : undefined}>{label}</Link>
          ))}
        </nav>
        <AdminResult {...comments} empty={status === "all" ? "No comments yet" : `No ${status} comments`} icon="engagement">
          {items.length > 0 && <>
            <div className="cf-panel-toolbar" role="group" aria-label="Bulk moderation">
              <label className="cf-check"><input type="checkbox" className="cf-check-input" aria-label="Select all visible comments"
                checked={items.length > 0 && items.every((comment) => selection.includes(comment.id))} disabled={busy}
                onChange={(event) => setSelection(event.target.checked ? items.map((comment) => comment.id) : [])} />
                {selected.length ? selected.length + " selected" : "Select All"}</label>
              <div className="cf-bulk-actions">
              <select className="cf-input" aria-label="Bulk comment action" value={bulkAction} disabled={busy} onChange={event => setBulkAction(event.target.value)}>
                <option value="">Bulk Actions</option>
                {status === "trash" ? <option value="restore">Restore</option> : <>
                  <option value="approved">Approve</option><option value="pending">Reject</option>
                  <option value="spam">Mark as spam</option><option value="trash">Move to Trash</option>
                </>}
              </select>
              <button type="button" className="cf-button cf-button-small" disabled={busy || !bulkAction || !selected.length || selected.length > 100} onClick={() => void applyBulk()}>Apply</button>
              </div>
            </div>
            <AdminTable label="Comments" rows={items} columns={[
            { title: "Select", layout: "selection", cell: (comment) => <input type="checkbox" className="cf-check-input" aria-label={"Select comment " + comment.id}
                checked={selection.includes(comment.id)} disabled={busy}
                onChange={event => { const checked = event.target.checked; setSelection(current => checked ? [...current, comment.id] : current.filter(id => id !== comment.id)); }} /> },
            { title: "Author", layout: "wide", cell: (comment) => <><span className="cf-cell-title">{comment.author_name}</span><span className="cf-cell-meta">{comment.author_email}</span></> },
            { title: "Comment", layout: "wide", cell: (comment) => (
              <>
                {comment.content}
                <time className="cf-cell-meta d-block" dateTime={comment.created_at}>{new Date(comment.created_at).toLocaleDateString()}</time>
                {replyTargetId === comment.id && (
                  <div className="mt-2 d-flex gap-2">
                    <input
                      className="cf-input"
                      placeholder="Write admin reply…"
                      value={replyContent}
                      onChange={(e) => setReplyContent(e.target.value)}
                    />
                    <button type="button" className="cf-button cf-button-small cf-button-primary" onClick={() => submitReply(comment.id)}>
                      Send
                    </button>
                    <button type="button" className="cf-button cf-button-small" onClick={() => setReplyTargetId(null)}>
                      Cancel
                    </button>
                  </div>
                )}
              </>
            ) },
            { title: "Post", cell: (comment) => comment.post_id && comment.post_title ? <Link className="cf-post-title" href={`/admin/post-editor?id=${comment.post_id}`}>{comment.post_title}</Link> : comment.post_title || "—" },
            { title: "Status", cell: (comment) => <AdminStatus value={comment.status} /> },
            { title: "Actions", layout: "actions", cell: (comment) => (
              <div className="cf-actions" aria-busy={pending === comment.id}>
                {comment.status === "trash" ? <button type="button" className="cf-button cf-button-small" disabled={busy} onClick={() => moderate(comment.id, "restore")}>Restore</button> : <>
                <button type="button" className="cf-button cf-button-small" disabled={busy || comment.status === "approved"} onClick={() => moderate(comment.id, "approved")}>Approve</button>
                <button type="button" className="cf-button cf-button-small" disabled={busy || comment.status === "pending"} onClick={() => moderate(comment.id, "pending")}>Reject</button>
                <button type="button" className="cf-button cf-button-small" disabled={busy} onClick={() => { setReplyTargetId(comment.id); setReplyContent(""); }}>Reply</button>
                <button type="button" className="cf-button cf-button-small" disabled={busy || comment.status === "spam"} onClick={() => moderate(comment.id, "spam")}>Spam</button>
                <button type="button" className="cf-button cf-button-small cf-button-danger" disabled={busy} onClick={() => moderate(comment.id, "delete")}><AdminOutlineIcon name="trash" size={15} /> Move to Trash</button></>}
              </div>
            ) }
          ]} /></>}
        </AdminResult>
      </section>
    </div>
  );
}
