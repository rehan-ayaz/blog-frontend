"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminFeedback, AdminPageHeader, AdminStatus, type AdminMessage } from "@/components/admin/AdminPage";
import { adminFetch } from "@/lib/admin-api";
import { parseWordPressExport, WORDPRESS_IMPORT_MAX_BYTES } from "@/lib/wordpress-import";
import styles from "./wordpress-import.module.css";

type ImportResult = {
  imported: Array<{ slug: string; status: string }>;
  skipped: string[];
  mediaAdded: number;
};

export default function WordPressImportPage() {
  const fileInput = useRef<HTMLInputElement>(null);
  const fileButton = useRef<HTMLButtonElement>(null);
  const [selectedFile, setSelectedFile] = useState<File>();
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<ReturnType<typeof parseWordPressExport>>();
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publish, setPublish] = useState(false);
  const [result, setResult] = useState<ImportResult>();
  const [message, setMessage] = useState<AdminMessage>();

  async function previewFile(file: File | undefined) {
    setSelectedFile(file);
    setPreview(undefined);
    setResult(undefined);
    setMessage(undefined);
    setPublish(false);
    if (!file) return;
    setChecking(true);
    try {
      if (file.size > WORDPRESS_IMPORT_MAX_BYTES) throw new Error("Choose a WordPress XML file up to 5 MB.");
      const data = parseWordPressExport(await file.text());
      setPreview(data);
      if (!data.posts.length) setMessage({ text: "No eligible WordPress posts were found.", error: true });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not read this export.", error: true });
    } finally {
      setChecking(false);
    }
  }

  async function importPosts(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview?.posts.length || saving || result) return;
    setSaving(true);
    setMessage(undefined);
    try {
      const sameOrigin = process.env.NODE_ENV === "development" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
      setResult(await adminFetch<ImportResult>("/api/admin/posts/wordpress-import", {
        method: "POST", body: JSON.stringify({ posts: preview.posts, publish, images: preview.images })
      }, { sameOrigin }));
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "The import could not be completed.", error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="cf-workspace">
      <AdminPageHeader title="WordPress Import" description="Bring posts into ContentFlow from a WordPress XML export."
        actions={<Link href="/admin/posts" className="cf-button">View Posts</Link>} />
      {message && <AdminFeedback message={message} />}
      <div className={styles.setup}>
        <section className="cf-panel" aria-labelledby="wordpress-upload-heading" aria-busy={checking}>
          <div className={styles.panel}>
            <h2 id="wordpress-upload-heading">Upload WordPress export</h2>
            <input ref={fileInput} type="file" hidden accept=".xml,text/xml,application/xml"
              disabled={checking || saving} onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void previewFile(file);
              }} />
            <div className={styles.dropzone} data-dragging={dragging || undefined}
              onDragOver={(event) => {
                if (!event.dataTransfer.types.includes("Files")) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = checking || saving ? "none" : "copy";
                if (!checking && !saving) setDragging(true);
              }}
              onDragLeave={(event) => {
                if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
              }}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                if (checking || saving) return;
                if (event.dataTransfer.files.length > 1) {
                  setMessage({ text: "Choose one WordPress XML export at a time.", error: true });
                  return;
                }
                const file = event.dataTransfer.files[0];
                if (file) void previewFile(file);
              }}>
              <span className={styles.fileIcon}><AdminOutlineIcon name="content" size={26} /></span>
              <strong>{checking ? "Reading export…" : "Drop your WordPress XML file here"}</strong>
              <span id="wordpress-upload-limits">WXR XML · Up to 5 MB and 300 posts</span>
              <button ref={fileButton} type="button" className="cf-button cf-button-primary" aria-describedby="wordpress-upload-limits"
                disabled={checking || saving} onClick={() => fileInput.current?.click()}>
                {selectedFile ? "Change file" : "Choose XML file"}
              </button>
            </div>
            {selectedFile && (
              <div className={styles.fileSummary}>
                <AdminOutlineIcon name={preview?.posts.length ? "check" : "content"} size={19} />
                <div role="status">
                  <strong>{selectedFile.name}</strong>
                  <span>{Math.max(1, Math.round(selectedFile.size / 1024)).toLocaleString()} KB · {checking ? "Reading" : preview?.posts.length ? "Preview ready" : "Review required"}</span>
                </div>
                <button type="button" className="cf-button cf-button-small" disabled={checking || saving}
                  onClick={() => { void previewFile(undefined); fileButton.current?.focus(); }}>
                  Remove
                </button>
              </div>
            )}
          </div>
        </section>
        <aside className={`cf-panel ${styles.panel} ${styles.guide}`} aria-labelledby="wordpress-guide-heading">
          <h2 id="wordpress-guide-heading">Get your WordPress export</h2>
          <ol>
            <li>Open <strong>Tools → Export</strong> in your WordPress dashboard.</li>
            <li>Select <strong>Posts</strong> and download the export file.</li>
            <li>Choose the XML file here and review the preview.</li>
          </ol>
          <p>Image references appear in Media Library under WordPress and use their original URLs. Plugin layouts are excluded.</p>
        </aside>
      </div>
      {preview && (
        <section className="cf-panel" aria-labelledby="wordpress-preview-heading" aria-busy={saving}>
          <h2 id="wordpress-preview-heading" className={styles.previewTitle}>Import preview</h2>
          <form className={styles.preview} onSubmit={importPosts}>
              <dl className={styles.metrics}>
                <div><dt>Total Posts</dt><dd>{preview.counts.total}</dd></div>
                <div><dt>Published</dt><dd>{preview.counts.published}</dd></div>
                <div><dt>Draft</dt><dd>{preview.counts.draft}</dd></div>
                {preview.counts.trash > 0 && <div><dt>Trash</dt><dd>{preview.counts.trash}</dd></div>}
                <div><dt>Attachment references</dt><dd>{preview.attachments}</dd></div>
                <div><dt>Posts excluded</dt><dd>{preview.skipped}</dd></div>
              </dl>
              {preview.posts.length > 0 && (
              <div className="cf-table-frame">
                <table className="cf-data-table" aria-label="WordPress posts preview">
                  <thead><tr><th scope="col">Post</th><th scope="col">WordPress status</th><th scope="col">Category</th><th scope="col">Tags</th></tr></thead>
                  <tbody>{preview.posts.map((post) => (
                    <tr key={post.slug}>
                      <td>{post.title}</td>
                      <td><AdminStatus value={post.source_status === "publish" ? "published" : post.source_status} /></td>
                      <td>{post.category?.name ?? "—"}</td>
                      <td>{post.tags.length ? post.tags.map((tag) => tag.name).join(", ") : "—"}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
              )}
              {result ? (
                <div className="cf-panel-stack">
                  <AdminFeedback message={{ text: `Imported ${result.imported.length} posts. Skipped ${result.skipped.length} existing slugs. Added ${result.mediaAdded} images to Media Library.` }} />
                  {result.skipped.length > 0 && <p className="cf-muted">{result.skipped.join(", ")}</p>}
                  <div><Link href="/admin/posts" className="cf-button">View Posts</Link></div>
                </div>
              ) : preview.posts.length > 0 && (
                <div className={styles.importActions}>
                  <div>
                    <label className="cf-check">
                      <input type="checkbox" className="cf-check-input" checked={publish} disabled={saving}
                        onChange={(event) => setPublish(event.target.checked)} />
                      Keep published posts published
                    </label>
                    <small className="cf-field-hint">Draft is the default. Matching slugs are skipped.</small>
                  </div>
                  <button type="submit" className="cf-button cf-button-primary" disabled={saving}>
                    {saving ? "Importing…" : publish ? "Import posts and retain published status" : "Import as drafts"}
                  </button>
                </div>
              )}
          </form>
        </section>
      )}
    </div>
  );
}
