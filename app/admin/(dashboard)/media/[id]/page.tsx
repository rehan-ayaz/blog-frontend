"use client";

import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, type AdminMessage } from "@/components/admin/AdminPage";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { MediaImageEditor } from "@/components/admin/MediaImageEditor";
import { adminFetch } from "@/lib/admin-api";
import { copyMediaUrl, isMediaPdf, mediaAccept, mediaDate, mediaDownload, mediaHref, type MediaAsset } from "@/lib/media-library";
import { uploadAdminMedia } from "@/lib/uploads";
import { descriptiveAlt } from "@/backend/src/seo-alt";

function Preview({ asset, revision }: { asset: MediaAsset; revision: number }) {
  const [local, setLocal] = useState(false);
  const baseHref = mediaHref(asset.url);
  const href = local && baseHref ? baseHref + (baseHref.includes("?") ? "&" : "?") + "local=1" : baseHref;
  const src = revision && href && asset.stored_in_database !== false
    ? href + (href.includes("?") ? "&" : "?") + "preview=" + revision
    : href;
  if (!src) return <p className="cf-muted">This attachment has no valid preview URL.</p>;
  if (asset.type === "image") {
    return <img src={src} alt={asset.alt_text || asset.name} onError={() => { if (asset.cloudinary_url && asset.stored_in_database && !local) setLocal(true); }} style={{ display: "block", maxWidth: "100%", maxHeight: "min(60vh, 38rem)", objectFit: "contain" }} />;
  }
  if (asset.type === "video") return <video src={src} controls preload="metadata" style={{ display: "block", width: "100%", maxWidth: "60rem", maxHeight: "min(60vh, 38rem)", aspectRatio: "16 / 9", background: "var(--cf-surface-muted)" }} />;
  if (asset.type === "audio") return <audio src={src} controls preload="metadata" style={{ display: "block", width: "100%", maxWidth: "36rem" }} />;
  if (isMediaPdf(asset) && (asset.stored_in_database || src.startsWith("/api/media/files/"))) {
    return <iframe title={"PDF preview: " + asset.name} src={src} referrerPolicy="no-referrer" style={{ width: "100%", height: "min(65vh, 45rem)", border: 0 }} />;
  }
  return <p className="cf-muted">Inline preview is unavailable. Use Open or Download to view this file.</p>;
}

function MediaAttachment({ asset, reload }: { asset: MediaAsset; reload: () => void }) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [editingImage, setEditingImage] = useState(false);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState<AdminMessage>();
  const [draft, setDraft] = useState({
    name: asset.name, title: asset.title ?? "", alt_text: asset.alt_text ?? "",
    caption: asset.caption ?? "", description: asset.description ?? ""
  });
  const href = mediaHref(asset.url);

  async function saveDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setMessage(undefined);
    try {
      await adminFetch("/api/admin/media/" + asset.id, {
        method: "PATCH", body: JSON.stringify(Object.fromEntries(Object.entries(draft).map(([key, value]) => [key, value.trim()])))
      });
      setMessage({ text: "Attachment details saved." });
      reload();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not save attachment details.", error: true });
    } finally { setBusy(false); }
  }

  async function replaceFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const notice = asset.stored_in_database
      ? "Replace this file everywhere its library URL is used? The attachment ID and URL will stay the same."
      : "This file is linked from outside the database. Replace it in the library with a new uploaded URL? Existing references to the old external URL will not change.";
    if (!window.confirm(notice)) return;
    setBusy(true); setEditingImage(false); setMessage(undefined);
    try {
      await uploadAdminMedia(file, { folder: asset.folder, replace_id: asset.id });
      setRevision(Date.now());
      setMessage({ text: "File replaced. Attachment details were preserved." });
      reload();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not replace the file.", error: true });
    } finally { setBusy(false); }
  }

  async function remove() {
    if (!window.confirm("Permanently remove this media item? Links to uploaded files may stop working.")) return;
    setBusy(true); setMessage(undefined);
    try {
      await adminFetch("/api/admin/media/" + asset.id, { method: "DELETE" });
      router.push("/admin/media");
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not remove media.", error: true });
      setBusy(false);
    }
  }

  async function copy() {
    try { await copyMediaUrl(asset); setMessage({ text: "Media URL copied." }); }
    catch (error) { setMessage({ text: error instanceof Error ? error.message : "Could not copy the URL.", error: true }); }
  }

  return <>
    <AdminPageHeader title={asset.name} description="Media attachment"
      actions={<Link className="cf-button cf-button-small" href="/admin/media">Back to Media Library</Link>} />
    {message && <AdminFeedback message={message} />}
    <section className="cf-panel" aria-label="Attachment preview">
      <AdminPanelHeader title="Preview" icon="media" />
      <div className="cf-panel-body cf-stack">
        <Preview asset={asset} revision={revision} />
        <div className="cf-actions">
          {href && <>
            <a className="cf-button cf-button-small" href={href} target="_blank" rel="noopener noreferrer">Open</a>
            <a className="cf-button cf-button-small" href={mediaDownload(asset)} download={asset.name} target="_blank" rel="noopener noreferrer">Download</a>
            <button type="button" className="cf-button cf-button-small" onClick={() => void copy()}>Copy URL</button>
          </>}
          {asset.type === "image" && href && !/\.svg(?:[?#]|$)/i.test(href) && asset.mime_type !== "image/svg+xml" &&
            <button type="button" className="cf-button cf-button-small" disabled={busy}
              onClick={() => setEditingImage(!editingImage)}>{editingImage ? "Close Image Editor" : "Edit Image"}</button>}
          <input className="cf-visually-hidden" ref={fileInput} type="file" tabIndex={-1} aria-label="Replacement file"
            accept={mediaAccept} disabled={busy} onChange={(event) => void replaceFile(event)} />
          <button className="cf-button cf-button-small" type="button" disabled={busy} onClick={() => fileInput.current?.click()}>Replace Media</button>
        </div>
        {editingImage && <MediaImageEditor asset={asset} onSave={async (file, width, height) => {
          const result = await uploadAdminMedia<MediaAsset>(file, {
            folder: asset.folder, title: asset.title ? (asset.title + " (edited)").slice(0,255) : "", alt_text: asset.alt_text,
            caption: asset.caption, description: asset.description, width, height
          });
          router.push("/admin/media/" + result.media.id);
        }} />}
      </div>
    </section>
    <section className="cf-panel" aria-label="Attachment details">
      <AdminPanelHeader title="Attachment Details" icon="edit" />
      <div className="cf-panel-body cf-stack">
        <dl className="cf-profile-details">
          <div><dt>File type</dt><dd>{asset.mime_type || asset.type}</dd></div>
          {asset.cloudinary_verified_at && asset.cloudinary_url && <><div><dt>Storage</dt><dd>Cloudinary · original retained</dd></div><div><dt>Cloudinary URL</dt><dd><a href={mediaHref(asset.cloudinary_url)} target="_blank" rel="noopener noreferrer">{asset.cloudinary_url}</a></dd></div><div><dt>Public ID</dt><dd>{asset.cloudinary_public_id}</dd></div></>}
          <div><dt>Size</dt><dd>{asset.size || "—"}</dd></div>
          <div><dt>Uploaded (UTC)</dt><dd>{mediaDate(asset.created_at)}</dd></div>
          <div><dt>Folder</dt><dd>{asset.folder || "—"}</dd></div>
          {asset.width && asset.height ? <div><dt>Dimensions</dt><dd>{asset.width} × {asset.height}</dd></div> : null}
        </dl>
        {href && <div className="cf-field"><label htmlFor="attachment-url">File URL</label>
          <input id="attachment-url" className="cf-input" value={href} readOnly onFocus={(event) => event.target.select()} /></div>}
        <form className="cf-stack" onSubmit={(event) => void saveDetails(event)}>
          {([["name", "File name", 255], ["title", "Title", 255], ["alt_text", "Alt text", 255], ["caption", "Caption", 500], ["description", "Description", 1000]] as const).map(([key, label, length]) => (
            <div className="cf-field" key={key}>
              <label htmlFor={"attachment-" + key}>{label}</label>
              {key === "description" ? <textarea id={"attachment-" + key} className="cf-input" rows={3} maxLength={length} value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} />
                : <input id={"attachment-" + key} className="cf-input" maxLength={length} required={key === "name"} value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} />}
            </div>
          ))}
          {asset.type === "image" && <div className="cf-field">
            <strong>Image SEO &amp; accessibility</strong>
            <span className="cf-field-hint">{descriptiveAlt(draft.alt_text) ? "Descriptive alt text is supplied. Ensure it describes what the image contributes to the page." : draft.alt_text.trim() ? "Alt text appears generic or filename-only; describe the image." : "Alt text is empty. Add a meaningful description for informative images; leave it empty only for genuinely decorative images."}</span>
            <span className="cf-field-hint">A relevant file name and caption can help users understand the image. Media files do not receive an article SEO score.</span>
          </div>}
          <div className="cf-actions">
            <button type="submit" className="cf-button cf-button-primary" disabled={busy || !draft.name.trim()}>Save Details</button>
            <button type="button" className="cf-button cf-button-danger" disabled={busy} onClick={() => void remove()}>Delete Permanently</button>
          </div>
        </form>
      </div>
    </section>
  </>;
}

export default function MediaAttachmentPage() {
  const { id } = useParams<{ id: string }>();
  const media = useAdminResource<{ media: MediaAsset }>("/api/admin/media/" + encodeURIComponent(id));
  const [lastAsset, setLastAsset] = useState<MediaAsset>();
  const current = media.data?.media;
  if (current && current !== lastAsset) setLastAsset(current);
  const asset = current ?? (lastAsset?.id === Number(id) ? lastAsset : undefined);
  return <div className="cf-workspace">
    {asset ? <MediaAttachment key={asset.id} asset={asset} reload={media.reload} /> : (
      <>
        <AdminPageHeader title="Media Attachment" actions={<Link className="cf-button cf-button-small" href="/admin/media">Back to Media Library</Link>} />
        <AdminResult {...media} empty="Media asset not found" icon="media">{null}</AdminResult>
      </>
    )}
  </div>;
}
