"use client";

import { useEffect, useId, useRef } from "react";
import { AdminOutlineIcon } from "./AdminIcons";
import type { SubmissionRow } from "./FormSubmissionsPanel";
import styles from "./SubmissionDetailsDialog.module.css";

function fieldLabel(key: string) {
  return key.replace(/[_-]+/g, " ").trim() || key;
}

function fieldOrder(key: string) {
  const label = fieldLabel(key).toLowerCase();
  if (/^(full name|name|first name|last name)$/.test(label)) return 0;
  if (/^(email|email address)$/.test(label)) return 1;
  if (/^(topic|subject)$/.test(label)) return 2;
  return label === "message" ? 4 : 3;
}

export function SubmissionDetailsDialog({ submission, onClose }: { submission: SubmissionRow; onClose: () => void }) {
  const titleId = useId();
  const formTitleId = useId();
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  const date = new Date(submission.created_at);
  const entries = Object.entries(submission.data ?? {}).sort(([a], [b]) => fieldOrder(a) - fieldOrder(b));

  return (
    <dialog ref={ref} className={styles.dialog} aria-labelledby={[titleId, formTitleId].join(" ")}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <p className={styles.eyebrow} id={titleId}>Submission #{submission.id}</p>
          <h2 id={formTitleId}>{submission.form_name_snapshot || "Deleted form"}</h2>
          <p className={styles.meta}>
            <span>Received <time dateTime={submission.created_at}>{date.toLocaleString()}</time></span>
            {submission.ip_address && <span>IP: {submission.ip_address}</span>}
          </p>
        </div>
        <button type="button" className={`cf-button cf-button-small ${styles.close}`} onClick={onClose}>
          <AdminOutlineIcon name="close" size={16} /> Close
        </button>
      </header>
      <div className={styles.body} tabIndex={0} role="region" aria-label="Submission fields">
        {entries.length > 0 ? <dl className={styles.fields}>
          {entries.map(([key, value]) => {
            const text = Array.isArray(value) ? value.join(", ") : String(value ?? "");
            const label = fieldLabel(key);
            const signature = text.startsWith("data:image/png;base64,");
            const wide = signature || /^(topic|subject|message|comments?|description|address|notes?)$/i.test(label)
              || /[\r\n]/.test(text) || text.length > 160;
            return <div className={wide ? [styles.field, styles.fieldWide].join(" ") : styles.field} key={key}>
              <dt>{label}</dt>
              <dd>{signature
                ? <img className={styles.signature} src={text} alt="Signature" />
                : <span className={styles.value}>{text || "—"}</span>}</dd>
            </div>;
          })}
        </dl> : <p className={styles.empty}>No fields were submitted.</p>}
        {!!submission.files?.length && (
          <section className={styles.field} aria-label="Attached files">
            <h3>Attached files</h3>
            <ul className={styles.files}>
              {submission.files.map((file) => (
                <li key={file.id}><a href={file.file_url.startsWith("/uploads/forms/") ? "/api/admin/forms/legacy-files/" + encodeURIComponent(file.file_url.slice("/uploads/forms/".length)) : file.file_url.startsWith("/api/admin/forms/files/") ? file.file_url : "#"} target="_blank" rel="noopener noreferrer">
                  <span>{file.file_name}</span><AdminOutlineIcon name="external" size={14} />
                  <small>{Math.max(1, Math.round(file.file_size / 1024))} KB</small>
                </a></li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </dialog>
  );
}
