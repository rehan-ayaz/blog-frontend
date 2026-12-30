"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, type AdminMessage } from "@/components/admin/AdminPage";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch, adminFetchResponse } from "@/lib/admin-api";
import styles from "./backup.module.css";

const endpoint = "/api/admin/backup";
type Entry = { id: string; kind: "manual" | "imported" | "safety"; createdAt: string; sizeBytes: number; manifest: { snapshotAt: string; tables: number; rows: number; sourceFiles: number } };
type History = { history: Entry[]; maxBytes: number; chunkBytes: number; exportChunkBytes?: number };
const kindLabels = { manual: "Complete backup", imported: "Imported backup", safety: "Safety backup" } as const;

function size(bytes: number) { return bytes >= 1024 * 1024 ? (bytes / (1024 * 1024)).toFixed(2) + " MB" : (bytes / 1024).toFixed(1) + " KB"; }
async function encodePart(blob: Blob) {
  const buffer = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  for (let at = 0; at < buffer.length; at += 8192) text += String.fromCharCode(...buffer.subarray(at, at + 8192));
  return btoa(text);
}
function errorText(error: unknown) { return error instanceof Error ? error.message : "The backup operation could not complete."; }

export default function BackupPage() {
  const resource = useAdminResource<History>(endpoint);
  const [passphrase, setPassphrase] = useState("");
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [file, setFile] = useState<File>();
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [fileError, setFileError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [message, setMessage] = useState<AdminMessage>();
  const [progress, setProgress] = useState<number>();
  const [restored, setRestored] = useState(false);
  const validPass = passphrase.length >= 12 && passphrase.length <= 256;
  const disabled = Boolean(busy || restored || resource.loading || !resource.data);

  function selectBackupFile(next?: File) {
    if (!next) return;
    if (!resource.data || !next.name.toLowerCase().endsWith(".cfbackup") || !next.size || next.size > resource.data.maxBytes) {
      setFile(undefined);
      setFileError("Choose a valid .cfbackup file within the size limit.");
      return;
    }
    setFile(next);
    setFileError(undefined);
    setMessage(undefined);
  }

  async function create() {
    if (disabled || !validPass) return;
    setShowPassphrase(false); setBusy("create"); setMessage(undefined);
    try {
      await adminFetch(endpoint + "/create", { method:"POST", body:JSON.stringify({passphrase}) });
      setMessage({text:"Complete backup created. Export it and keep its passphrase separately in a safe place."});
      setPassphrase(""); resource.reload();
    } catch (error) { setMessage({text:errorText(error), error:true}); }
    finally { setBusy(undefined); }
  }

  async function importFile() {
    if (disabled || !validPass || !file || !resource.data) return;
    if (!file.name.toLowerCase().endsWith(".cfbackup") || !file.size || file.size > resource.data.maxBytes) {
      setMessage({text:"Select a supported .cfbackup file within the size limit.",error:true});return;
    }
    setShowPassphrase(false); setBusy("import"); setMessage(undefined); setProgress(0);
    let uploadId: string | undefined;
    try {
      const session = await adminFetch<{id:string}>(endpoint + "/import/start", { method:"POST",body:JSON.stringify({size:file.size}) });
      uploadId = session.id;
      for (let offset=0;offset<file.size;) {
        const part = file.slice(offset, Math.min(offset + resource.data.chunkBytes,file.size));
        const result = await adminFetch<{received:number}>(endpoint + "/import/" + uploadId, { method:"PATCH",body:JSON.stringify({offset,data:await encodePart(part)}) });
        if (result.received !== offset + part.size) throw new Error("Import upload did not advance correctly.");
        offset = result.received; setProgress(Math.round(offset / file.size * 100));
      }
      await adminFetch(endpoint + "/import/" + uploadId + "/finish", { method:"POST",body:JSON.stringify({passphrase}) });
      uploadId = undefined;
      setFile(undefined); setFileError(undefined); setPassphrase("");
      setMessage({text:"Import validated and added to Backup History. No website data has changed. To restore it, enter the same passphrase and choose Restore."});
      resource.reload();
    } catch (error) {
      if (uploadId) await adminFetch(endpoint + "/import/" + uploadId, {method:"DELETE"}).catch(() => {});
      setMessage({text:errorText(error),error:true});
    } finally { setBusy(undefined); setProgress(undefined); }
  }

  async function exportFile(entry: Entry) {
    if (disabled) return;
    setBusy(entry.id); setMessage(undefined);
    try {
      const parts: Blob[] = [];
      const chunkSize = resource.data?.exportChunkBytes;
      if (!chunkSize) {
        // A still-running local API from before the hosted update can export
        // directly. Hosted deployments advertise their bounded chunk size.
        const response = await adminFetchResponse(endpoint + "/" + entry.id + "/export");
        if (!response.ok) throw new Error("Backup export was not available.");
        const part = await response.blob();
        if (part.size !== entry.sizeBytes) throw new Error("Backup export was incomplete. Please retry.");
        parts.push(part);
      } else {
        for (let offset = 0; offset < entry.sizeBytes; ) {
          const response = await adminFetchResponse(endpoint + "/" + entry.id + "/export-chunk?offset=" + offset);
          if (!response.ok) throw new Error("Backup export was not available.");
          const part = await response.blob();
          if (part.size !== Math.min(chunkSize,entry.sizeBytes - offset)) throw new Error("Backup export was incomplete. Please retry.");
          parts.push(part);
          offset += part.size;
        }
      }
      const url = URL.createObjectURL(new Blob(parts,{type:"application/octet-stream"}));
      const a = document.createElement("a");
      a.href = url; a.download = "contentflow-" + entry.id + ".cfbackup";
      a.click(); window.setTimeout(() => URL.revokeObjectURL(url),60000);
      setMessage({text:"Encrypted backup exported."});
    } catch (error) { setMessage({text:errorText(error),error:true}); }
    finally { setBusy(undefined); }
  }

  async function remove(entry: Entry) {
    if (disabled || !window.confirm("Permanently delete this backup from Backup History? Export a copy first if needed.")) return;
    setBusy(entry.id); setMessage(undefined);
    try {
      await adminFetch(endpoint + "/" + entry.id, {method:"DELETE",body:JSON.stringify({confirmed:true})});
      setMessage({text:"Backup deleted. Website data was not changed."}); resource.reload();
    } catch (error) { setMessage({text:errorText(error),error:true}); }
    finally { setBusy(undefined); }
  }

  async function restore(entry: Entry) {
    if (disabled || !validPass) return;
    if (!window.confirm("Restore this backup? Current database content will be replaced only after validation and a safety backup. Existing website source is not overwritten. Login and pending email sessions will be cleared or held for review. Continue?")) return;
    setShowPassphrase(false);
    setBusy(entry.id); setMessage(undefined);
    try {
      await adminFetch<{safetyBackupId:string;restoredTables:number}>(endpoint + "/" + entry.id + "/restore", {method:"POST",body:JSON.stringify({passphrase,confirmed:true})});
      setPassphrase(""); setShowPassphrase(false); setRestored(true);
      setMessage({text:"Restore completed. A pre-restore safety backup is saved in Backup History. Sign in again to continue."});
    } catch (error) { setMessage({text:errorText(error),error:true}); }
    finally { setBusy(undefined); }
  }

  return <div className="cf-workspace">
    <AdminPageHeader title="Backup" description="Create, export, import and safely restore encrypted backups."
      actions={<button type="button" className="cf-button" disabled={disabled} onClick={resource.reload}><AdminOutlineIcon name="refresh" size={16}/> Refresh</button>} />
    {message && <AdminFeedback message={message}/>}
    {restored && <Link className="cf-button cf-button-primary" href="/cf-panel">Sign in again</Link>}
    <AdminResult {...resource} empty="Backup tools are unavailable" icon="database">
      {resource.data && <>
        <section className="cf-panel" aria-label="Backup and restore tools">
          <AdminPanelHeader title="Backup & Restore" icon="database"/>
          <div className="cf-panel-body cf-form-stack">
            <div className={styles.notice}><strong>Encrypted recovery files</strong><p>Each backup contains the database, database-stored media, and a snapshot of website/admin source. Source files are included for recovery but are never overwritten automatically. Keep the passphrase securely; it cannot be recovered.</p></div>
            <div className={styles.field}>
              <label htmlFor="backup-passphrase">Backup passphrase</label>
              <div className={styles.passphraseWrap}>
                <input id="backup-passphrase" className="cf-input" type={showPassphrase ? "text" : "password"} value={passphrase} onChange={event => setPassphrase(event.target.value)} minLength={12} maxLength={256} autoComplete="new-password" placeholder="At least 12 characters" disabled={Boolean(busy || restored)} aria-describedby="backup-passphrase-help" />
                <button type="button" className={styles.eye} aria-controls="backup-passphrase" aria-pressed={showPassphrase}
                  aria-label={showPassphrase ? "Hide backup passphrase" : "Show backup passphrase"}
                  title={showPassphrase ? "Hide passphrase" : "Show passphrase"} disabled={Boolean(busy || restored)} onClick={() => setShowPassphrase(visible => !visible)}>
                  <AdminOutlineIcon name={showPassphrase ? "eye-off" : "eye"} size={18}/>
                </button>
              </div>
              <small id="backup-passphrase-help">Use this passphrase for creating, importing, or restoring an encrypted backup. It is not stored.</small>
            </div>
            <div className={styles.grid}>
              <article className={styles.card}>
                <AdminOutlineIcon name="database" size={30}/>
                <h3>Complete Backup / Export</h3>
                <p>Create a complete encrypted snapshot. Export the .cfbackup file from Backup History.</p>
                <button type="button" className="cf-button cf-button-primary" disabled={disabled || !validPass} onClick={() => void create()}>{busy === "create" ? "Creating backup…" : "Create Complete Backup"}</button>
              </article>
              <article className={styles.card}>
                <AdminOutlineIcon name="refresh" size={30}/>
                <h3>Import / Restore</h3>
                <p>Choose a .cfbackup file. Import validates its contents before it can be restored. Maximum {size(resource.data.maxBytes)}.</p>
                <div className={styles.uploadField}>
                  <input ref={fileInput} id="backup-file" className={styles.nativeFile} type="file" accept=".cfbackup,application/octet-stream" disabled={disabled}
                    aria-label="Choose backup file" tabIndex={-1} onChange={event => { selectBackupFile(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }}/>
                  <button type="button" className={styles.dropzone} data-dragging={dragging || undefined} disabled={disabled}
                    aria-describedby="backup-file-help" onClick={() => fileInput.current?.click()}
                    onDragOver={event => { event.preventDefault(); if (!disabled) { event.dataTransfer.dropEffect = "copy"; setDragging(true); } }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={event => { event.preventDefault(); setDragging(false); if (!disabled) selectBackupFile(event.dataTransfer.files[0]); }}>
                    <span className={styles.uploadIcon}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 16V4m-5 5 5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></svg></span>
                    <span className={styles.uploadPrompt}><strong>{file ? "Choose another backup" : "Choose backup file"}</strong><span id="backup-file-help">Click to browse or drag &amp; drop a .cfbackup file</span></span>
                    <span className={styles.uploadBrowse}>Browse</span>
                  </button>
                  {file && <div className={styles.fileDetails} aria-live="polite">
                    <AdminOutlineIcon name="content" size={21}/>
                    <span className={styles.fileName}><strong>{file.name}</strong><small>{size(file.size)} · CFBackup file</small></span>
                    <button type="button" className={styles.removeFile} disabled={disabled} aria-label="Remove selected backup file" title="Remove file" onClick={() => { setFile(undefined); setFileError(undefined); }}>
                      <AdminOutlineIcon name="close" size={17}/>
                    </button>
                  </div>}
                  {fileError && <p role="alert" className={styles.fileError}>{fileError}</p>}
                  {progress !== undefined && <div className={styles.progress}><span>Uploading backup… {progress}%</span><progress aria-label="Import progress" value={progress} max={100}/></div>}
                </div>
                <button type="button" className="cf-button cf-button-primary" disabled={disabled || !validPass || !file} onClick={() => void importFile()}>{busy === "import" ? "Importing…" : "Import / Validate Backup"}</button>
              </article>
            </div>
          </div>
        </section>
        <section className="cf-panel" aria-label="Backup history">
          <AdminPanelHeader title="Backup History" icon="database"/>
          <div className="cf-panel-body">
            {!resource.data.history.length ? <p>No backups yet. Create a complete backup to get started.</p> :
              <div className={styles.tableWrap}><table className={styles.table}>
                <thead><tr><th>Backup</th><th>Created</th><th>Size</th><th>Contents</th><th>Actions</th></tr></thead>
                <tbody>{resource.data.history.map(entry => <tr key={entry.id}>
                  <td><strong>{kindLabels[entry.kind]}</strong><small className={styles.subtext}>{new Date(entry.manifest.snapshotAt).toLocaleString()}</small></td>
                  <td>{new Date(entry.createdAt).toLocaleString()}</td><td>{size(entry.sizeBytes)}</td>
                  <td>{entry.manifest.tables} tables, {entry.manifest.rows.toLocaleString()} rows, {entry.manifest.sourceFiles} source files</td>
                  <td><div className={styles.actions}>
                    <button type="button" className="cf-button cf-button-small" disabled={disabled} onClick={() => void remove(entry)}>Delete</button>
                    <button type="button" className="cf-button cf-button-small cf-button-primary" disabled={disabled || !validPass} onClick={() => void restore(entry)}>Restore</button>
                    <button type="button" className="cf-button cf-button-small" disabled={disabled} onClick={() => void exportFile(entry)}>Export</button>
                  </div></td>
                </tr>)}</tbody>
              </table></div>}
          </div>
        </section>
      </>}
    </AdminResult>
  </div>;
}
