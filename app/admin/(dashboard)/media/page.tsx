"use client";

import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, type AdminMessage } from "@/components/admin/AdminPage";
import { AdminSearchInput } from "@/components/admin/AdminSearchInput";
import { AdminCloudinarySettings } from "@/components/admin/AdminCloudinarySettings";
import { useAdminRole } from "@/components/admin/AdminShell";
import { MediaUploadCalendar } from "@/components/admin/MediaUploadCalendar";
import styles from "./media-library.module.css";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";
import { uploadAdminMedia } from "@/lib/uploads";

import { copyMediaUrl, mediaAccept, mediaDate, mediaHref, type MediaAsset as MediaRow } from "@/lib/media-library";

const mediaFilters = [
  { value: "all", label: "All Media" },
  { value: "image", label: "Images" },
  { value: "video", label: "Videos" },
  { value: "audio", label: "Audio" },
  { value: "document", label: "Documents" }
] as const;

function MediaPreview({ asset }: { asset: MediaRow }) {
  const [failed, setFailed] = useState(false);
  const [local, setLocal] = useState(false);
  const base = mediaHref(asset.url);
  const src = local && base ? base + (base.includes("?") ? "&" : "?") + "local=1" : base;
  return (
    <div className="cf-media-preview">
      {asset.type === "image" && mediaHref(asset.url) && !failed
        ? <img src={src} alt="" loading="lazy" decoding="async" onError={() => asset.cloudinary_url && asset.stored_in_database && !local ? setLocal(true) : setFailed(true)} />
        : <AdminOutlineIcon name={asset.type === "image" ? "media" : "content"} size={32} />}
    </div>
  );
}

function MediaLibraryTabs({ cloudinary }: { cloudinary: boolean }) {
  return <nav className="cf-filter-tabs" aria-label="Media Library sections">
    <Link className="cf-button cf-button-small cf-filter-tab" href="/admin/media?type=all" aria-current={!cloudinary ? "page" : undefined}>Library</Link>
    <Link className="cf-button cf-button-small cf-filter-tab" href="/admin/media?tab=cloudinary" aria-current={cloudinary ? "page" : undefined}>Cloudinary</Link>
  </nav>;
}

export default function AdminMediaPage() {
  const cloudinary = useSearchParams().get("tab") === "cloudinary";
  const role = useAdminRole();
  const canManageCloudinary = role === "admin";
  if (!cloudinary) return <MediaLibraryWorkspace canManageCloudinary={canManageCloudinary} />;
  return <div className={"cf-workspace " + styles.workspace}>
    <AdminPageHeader title="Media Library" description="Find and manage images, video, audio and documents." />
    {canManageCloudinary ? <><MediaLibraryTabs cloudinary /><AdminCloudinarySettings /></> : <p className="cf-muted">Cloudinary settings require administrator access.</p>}
  </div>;
}

function MediaLibraryWorkspace({ canManageCloudinary }: { canManageCloudinary: boolean }) {
  const query = useSearchParams().get("type");
  const type = mediaFilters.some((option) => option.value === query) ? query! : "all";
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [date, setDate] = useState("");
  const [page, setPage] = useState(1);
  const [view, setView] = useState<"grid" | "list">("grid");
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 220);
    return () => window.clearTimeout(timer);
  }, [search]);
  const filters = new URLSearchParams({ type, page: String(page), limit: "24" });
  if (debouncedSearch) filters.set("search", debouncedSearch);
  if (date) filters.set("date", date);
  const media = useAdminResource<{ items: MediaRow[]; total: number; page: number; pages: number }>("/api/admin/media?" + filters);
  const items = media.data?.items ?? [];
  const currentPage = media.data?.page ?? page;
  const visibleSelected = items.filter((asset) => selected.includes(asset.id)).map((asset) => asset.id);
  function resetPage() { setPage(1); setSelected([]); }
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [draggingFile, setDraggingFile] = useState(false);
  const [pending, setPending] = useState<"add" | "upload" | "alt" | "bulk" | number>();
  const [editingAltId, setEditingAltId] = useState<number | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [altDraft, setAltDraft] = useState("");
  const [titleDraft, setTitleDraft] = useState("");
  const [captionDraft, setCaptionDraft] = useState("");
  const [descDraft, setDescDraft] = useState("");
  const [message, setMessage] = useState<AdminMessage>();

  async function uploadMediaFiles(files: File[]) {
    if (pending !== undefined || files.length === 0) return;
    if (files.length > 8) {
      setMessage({ text: "Choose up to 8 files per upload.", error: true });
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setPending("upload");
    setMessage(undefined);
    try {
      const failed: string[] = [];
      let uploaded = 0;
      for (const file of files) {
        try {
          await uploadAdminMedia(file, { folder: "Uploads", alt_text: file.name.replace(/\.[^.]+$/, "").slice(0, 255) });
          uploaded++;
        } catch (error) {
          failed.push(file.name + ": " + (error instanceof Error ? error.message : "Upload failed."));
        }
      }
      const summary = uploaded === 1 && files.length === 1
        ? "Uploaded " + (files[0]?.name ?? "file") + " to media library."
        : "Uploaded " + uploaded + " of " + files.length + " files.";
      setMessage({ text: [summary, ...failed].join(" "), error: failed.length > 0 });
      if (uploaded > 0) { resetPage(); media.reload(); }
    } finally {
      setPending(undefined);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function onFileUpload(event: ChangeEvent<HTMLInputElement>) {
    await uploadMediaFiles(Array.from(event.target.files ?? []));
  }

  function onFileDrop(event: DragEvent<HTMLButtonElement>) {
    event.preventDefault();
    setDraggingFile(false);
    void uploadMediaFiles(Array.from(event.dataTransfer.files));
  }

  async function onAdd(event: FormEvent) {
    event.preventDefault();
    setPending("add");
    setMessage(undefined);
    try {
      await adminFetch("/api/admin/media", { method: "POST", body: JSON.stringify({ name: name.trim(), url: url.trim(), type: "image" }) });
      setName("");
      setUrl("");
      setMessage({ text: "Image added to the media library." });
      media.reload();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not add the image.", error: true });
    } finally {
      setPending(undefined);
    }
  }

  async function onSaveAlt(asset: MediaRow) {
    setPending("alt");
    setMessage(undefined);
    try {
      await adminFetch(`/api/admin/media/${asset.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: nameDraft.trim() || asset.name,
          alt_text: altDraft.trim(),
          title: titleDraft.trim(),
          caption: captionDraft.trim(),
          description: descDraft.trim()
        })
      });
      setEditingAltId(null);
      setMessage({ text: `Updated metadata for ${asset.name}.` });
      media.reload();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not update alt text.", error: true });
    } finally {
      setPending(undefined);
    }
  }

  async function onDelete(id: number) {
    if (!window.confirm("Permanently remove this media item? Links to uploaded files may stop working.")) return;
    setPending(id);
    setMessage(undefined);
    try {
      await adminFetch(`/api/admin/media/${id}`, { method: "DELETE" });
      setMessage({ text: "Asset removed from the media library." });
      media.reload();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not remove the asset.", error: true });
    } finally {
      setPending(undefined);
    }
  }

  async function onCopy(asset: MediaRow) {
    try {
      await copyMediaUrl(asset);
      setMessage({ text: "Media URL copied." });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not copy the URL.", error: true });
    }
  }

  async function bulkDelete() {
    if (!visibleSelected.length || !window.confirm("Permanently remove " + visibleSelected.length + " selected item(s)? Links to uploaded files may stop working.")) return;
    setPending("bulk");
    setMessage(undefined);
    try {
      const result = await adminFetch<{ deleted: number }>("/api/admin/media/bulk-delete", {
        method: "POST", body: JSON.stringify({ ids: visibleSelected })
      });
      setSelected([]);
      setMessage({ text: "Removed " + result.deleted + " media item(s)." });
      media.reload();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not remove the selected assets.", error: true });
    } finally { setPending(undefined); }
  }

  function selectInput(asset: MediaRow) {
    return <label className="cf-actions">
      <input type="checkbox" className="cf-check-input" aria-label={"Select " + asset.name}
        checked={selected.includes(asset.id)} disabled={pending !== undefined}
        onChange={() => setSelected((current) => current.includes(asset.id) ? current.filter((id) => id !== asset.id) : [...current, asset.id])} />
      <span className="cf-visually-hidden">Select {asset.name}</span>
    </label>;
  }

  return (
    <div className={"cf-workspace " + styles.workspace}>
      <AdminPageHeader title="Media Library" description="Find and manage images, video, audio and documents." />
      {canManageCloudinary && <MediaLibraryTabs cloudinary={false} />}
      {message && <AdminFeedback message={message} />}
      <section className="cf-panel" aria-label="Add an image by URL">
        <AdminPanelHeader title="Add Image" icon="plus" />
        <form className="cf-panel-body cf-media-form" onSubmit={onAdd}>
          <div className="cf-field">
            <label htmlFor="media-name">Asset Name</label>
            <input id="media-name" className="cf-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={255} required />
          </div>
          <div className="cf-field">
            <label htmlFor="media-url">Image URL</label>
            <input id="media-url" className="cf-input" type="text" inputMode="url" placeholder="/images/posts/cover.jpg" value={url} onChange={(e) => setUrl(e.target.value)} required />
          </div>
          <div className="cf-field">
            <label htmlFor="media-file">Upload files (up to 8, 10 MB each)</label>
            <input
              ref={fileInputRef}
              id="media-file"
              className="cf-visually-hidden"
              type="file"
              accept={mediaAccept}
              multiple
              onChange={onFileUpload}
              disabled={pending !== undefined}
            />
            <button
              type="button"
              className="cf-input cf-media-upload-drop"
              data-dragging={draggingFile}
              disabled={pending !== undefined}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDraggingFile(true);
              }}
              onDragLeave={() => setDraggingFile(false)}
              onDrop={onFileDrop}
            >
              <AdminOutlineIcon name={pending === "upload" ? "refresh" : "media"} size={16} className={pending === "upload" ? "cf-spinning" : undefined} />
              <span>{pending === "upload" ? "Uploading file…" : "Click or drag files to upload"}</span>
            </button>
          </div>
          <button type="submit" className="cf-button cf-button-primary" disabled={pending !== undefined || !name.trim() || !url.trim()}>
            <AdminOutlineIcon name="plus" size={17} /> {pending === "add" ? "Adding…" : "Add Image"}
          </button>
        </form>
      </section>
      <section className="cf-panel" aria-label="Media assets" aria-busy={media.loading}>
        <AdminPanelHeader title="Library" icon="media" />
        <nav className="cf-filter-tabs" aria-label="Media type">
            {mediaFilters.map(({ value, label }) => <Link key={value} href={`/admin/media?type=${value}`} scroll={false} onClick={resetPage} className="cf-button cf-button-small cf-filter-tab" aria-current={type === value ? "page" : undefined}>{label}</Link>)}
          </nav>
          <div className="cf-filter-fields cf-list-filters" data-filters="one" role="search" aria-label="Media filters">
            <div className="cf-field cf-post-search"><label htmlFor="cf-media-search">Search</label><AdminSearchInput id="cf-media-search" ariaLabel="Search media" placeholder="Search media." value={search} onChange={(value) => { setSearch(value); resetPage(); }} /></div>
            <div className="cf-field"><span>Upload date</span><MediaUploadCalendar value={date} onChange={(next) => { setDate(next); resetPage(); }} /></div>
          </div>
        <div className={styles.toolbar + " cf-panel-toolbar"}>
          <div className={styles.tools} role="group" aria-label="Media library controls">
            <div className={styles.viewSwitch} role="group" aria-label="Media view">
              <button type="button" className={"cf-button cf-button-small" + (view === "grid" ? " cf-button-primary" : "")} aria-pressed={view === "grid"} onClick={() => setView("grid")}>Grid</button>
              <button type="button" className={"cf-button cf-button-small" + (view === "list" ? " cf-button-primary" : "")} aria-pressed={view === "list"} onClick={() => setView("list")}>List</button>
            </div>
            <button type="button" className="cf-button cf-button-small" aria-pressed={selecting} onClick={() => { setSelecting(!selecting); setSelected([]); }} disabled={pending !== undefined}>
              {selecting ? "Cancel selection" : "Bulk Select"}
            </button>
          </div>
          {selecting && <div className={styles.selectionActions} role="group" aria-label="Selection actions">
            <label className="cf-check"><input type="checkbox" className="cf-check-input" aria-label="Select all visible files"
              disabled={items.length === 0 || pending !== undefined} checked={items.length > 0 && visibleSelected.length === items.length}
              onChange={(event) => setSelected(event.target.checked ? items.map((asset) => asset.id) : [])} />
              {visibleSelected.length ? visibleSelected.length + " selected" : "Select All"}</label>
            <button type="button" className="cf-button cf-button-small cf-button-danger" onClick={() => void bulkDelete()}
              disabled={!visibleSelected.length || pending !== undefined}>Delete selected ({visibleSelected.length})</button>
          </div>}
        </div>
        <AdminResult {...media} empty={type === "image" ? "No images yet" : type === "document" ? "No documents yet" : "No assets yet"} icon="media">
          {items.length > 0 && view === "grid" && (
            <ul className="cf-media-grid">
              {items.map((asset) => (
                <li className="cf-media-card" key={asset.id}>
                  <MediaPreview key={asset.url} asset={asset} />
                  <div className="cf-media-info">
                    {asset.cloudinary_verified_at && <span className="cf-badge">Cloudinary</span>}
                    {selecting && selectInput(asset)}
                    <Link href={"/admin/media/" + asset.id} className="cf-cell-title">{asset.name}</Link>
                    <span className="cf-cell-meta">{[asset.folder, asset.type, asset.size].filter(Boolean).join(" · ")}</span>
                    <div className="cf-media-alt-row">
                      <span className="cf-cell-meta" title={asset.alt_text || "No alt text"}>
                        Alt: {asset.alt_text ? asset.alt_text : "—"}
                      </span>
                      <button
                        type="button"
                        className="cf-icon-inline-btn"
                        title="Edit media metadata & rename"
                        aria-label={`Edit metadata for ${asset.name}`}
                        onClick={() => {
                          setEditingAltId(editingAltId === asset.id ? null : asset.id);
                          setNameDraft(asset.name || "");
                          setAltDraft(asset.alt_text ?? "");
                          setTitleDraft(asset.title ?? "");
                          setCaptionDraft(asset.caption ?? "");
                          setDescDraft(asset.description ?? "");
                        }}
                      >
                        <AdminOutlineIcon name="edit" size={14} />
                      </button>
                    </div>
                    {editingAltId === asset.id && (
                      <div className="cf-stack" style={{ width: "100%", gap: 6 }}>
                        <input type="text" className="cf-input" placeholder="File name" value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} />
                        <input type="text" className="cf-input" placeholder="Alt text" value={altDraft} onChange={(e) => setAltDraft(e.target.value)} />
                        <input type="text" className="cf-input" placeholder="Title" value={titleDraft} onChange={(e) => setTitleDraft(e.target.value)} />
                        <input type="text" className="cf-input" placeholder="Caption" value={captionDraft} onChange={(e) => setCaptionDraft(e.target.value)} />
                        <input type="text" className="cf-input" placeholder="Description" value={descDraft} onChange={(e) => setDescDraft(e.target.value)} />
                        <button
                          type="button"
                          className="cf-button cf-button-small cf-button-primary"
                          disabled={pending !== undefined}
                          onClick={() => void onSaveAlt(asset)}
                        >
                          Save Details
                        </button>
                      </div>
                    )}
                    <div className="cf-actions">
                      {mediaHref(asset.url) && <a className="cf-button cf-button-small" href={mediaHref(asset.url)} target="_blank" rel="noopener noreferrer" aria-label={"Open " + asset.name + " in a new tab"}><AdminOutlineIcon name="external" size={15} /> Open</a>}
                      <button type="button" className="cf-button cf-button-small cf-button-danger" aria-label={`Remove ${asset.name}`} disabled={pending !== undefined} onClick={() => onDelete(asset.id)}><AdminOutlineIcon name="trash" size={15} /> {pending === asset.id ? "Removing…" : "Remove"}</button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {items.length > 0 && view === "list" && (
            <div className="cf-table-frame">
              <table className="cf-data-table cf-admin-list" role="table" aria-label="Media files">
                <thead><tr>
                  {selecting && <th scope="col">Select</th>}
                  <th scope="col">File</th><th scope="col">Type</th><th scope="col">Size</th>
                  <th scope="col">Uploaded (UTC)</th><th scope="col" data-layout="actions">Actions</th>
                </tr></thead>
                <tbody>
                  {items.map((asset) => (
                    <tr key={asset.id}>
                      {selecting && <td data-label="Select">{selectInput(asset)}</td>}
                      <td data-label="File" data-layout="wide"><Link href={"/admin/media/" + asset.id} className="cf-cell-title">{asset.name}</Link><span className="cf-cell-meta">{asset.folder}</span></td>
                      <td data-label="Type">{asset.type}</td><td data-label="Size">{asset.size || "—"}</td><td data-label="Uploaded (UTC)">{mediaDate(asset.created_at)}</td>
                      <td data-layout="actions" style={{ minWidth: 0 }}><div className="cf-actions">
                        <Link className="cf-button cf-button-small" href={"/admin/media/" + asset.id}>Details</Link>
                        <button type="button" className="cf-button cf-button-small" disabled={!mediaHref(asset.url)} onClick={() => void onCopy(asset)}>Copy URL</button>
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!media.loading && !media.error && !items.length && (
            <p className="cf-panel-body cf-muted" role="status">{search.trim() || date ? "No media matches your filters." : "No assets found."}</p>
          )}
          {!media.loading && !media.error && media.data && media.data.total > 0 && (
            <nav className="cf-panel-body cf-actions" aria-label="Media pagination">
              <button type="button" className="cf-button cf-button-small" disabled={currentPage <= 1 || pending !== undefined} onClick={() => { setPage(currentPage - 1); setSelected([]); }}>Previous</button>
              <span className="cf-pagination">Page {currentPage} of {media.data.pages} · {media.data.total} files</span>
              <button type="button" className="cf-button cf-button-small" disabled={currentPage >= media.data.pages || pending !== undefined} onClick={() => { setPage(currentPage + 1); setSelected([]); }}>Next</button>
            </nav>
          )}
        </AdminResult>
      </section>
    </div>
  );
}
