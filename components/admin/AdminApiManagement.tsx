"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { AdminFeedback, AdminPanelHeader, AdminResult, AdminStatus, AdminTable, type AdminMessage } from "@/components/admin/AdminPage";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";
import AdminPasswordField from "./AdminPasswordField";
import { ApiPermissionOptions, ApiPermissionsPicker, ApiPermissionSummary } from "./ApiPermissionsPicker";
import { normalizePermissions, permissionView, type PermissionOverview } from "./api-permission-view";
import permissionStyles from "./ApiPermissionsPicker.module.css";

type ApiKey = {
  id: string | number;
  name: string;
  description: string;
  permissions: string[];
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  status: "active" | "expired" | "revoked";
};
type Activity = {
  key_id: string | number;
  method: string;
  endpoint: string;
  status_code: number;
  duration_ms: number;
  error_summary: string | null;
  created_at: string;
};
type Overview = PermissionOverview & { keys: ApiKey[]; activity: Activity[]; baseUrl: string };
type Docs = {
  title: string;
  sections: { title: string; body: string }[];
  endpoints: { method: string; path: string; permission: string; notes: string }[];
  examples: { createDraft: unknown; readPost: unknown };
};
type KeyForm = { id?: ApiKey["id"]; name: string; description: string; permissions: string[]; expiresAt: string; originalExpiration?: string | null };
type OneTimeKey = { name: string; secret: string };
type OneTimeResponse = { key: ApiKey; secret: string };

const keyPath = "/api/admin/api-keys";
const emptyForm: KeyForm = { name: "", description: "", permissions: [], expiresAt: "" };
const breakText = { overflowWrap: "anywhere" } as const;
const wrapCode = { ...breakText, whiteSpace: "pre-wrap" } as const;
const dateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function dateLabel(value: string | null, empty: string): string {
  if (!value) return empty;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateFormatter.format(date) : empty;
}

function localDateInput(value: string | null): string {
  if (!value) return "";
  const when = new Date(value);
  if (!Number.isFinite(when.getTime())) return "";
  when.setTime(when.getTime() - when.getTimezoneOffset() * 60_000);
  return when.toISOString().slice(0, 16);
}

function safeLogText(value: string | null, maximum = 240): string {
  return String(value ?? "").replace(/Bearer\s+\S+/gi, "[redacted]")
    .replace(/\b(?:api[\s_-]?key|secret|token|password)\s*[:=]\s*[^\s,;]+/gi, "[redacted]")
    .replace(/\b(?:cfk|cfkey|cf_api|cfapi|cf_live|cf_test)_[a-z0-9_-]{12,}\b/gi, "[redacted]").slice(0, maximum);
}

function ClipboardButton({ value, children, onCopy }: {
  value: string; children: string; onCopy: (message: AdminMessage) => void;
}) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      onCopy({ text: "Copied to clipboard." });
    } catch {
      onCopy({ text: "Could not use the clipboard. Select the displayed value to copy it manually.", error: true });
    }
  }
  return <button type="button" className="cf-button cf-button-small" onClick={() => void copy()}>{children}</button>;
}

function OneTimeKeyDialog({ value, onDismiss }: { value: OneTimeKey; onDismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [show, setShow] = useState(false);
  const [copyMessage, setCopyMessage] = useState<AdminMessage>();

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);

  return (
    <dialog ref={dialog} aria-label="Copy your new API key" aria-describedby="api-new-secret-description" className="cf-panel"
      onCancel={(event) => { event.preventDefault(); onDismiss(); }}
      style={{ width: "min(520px, calc(100vw - 32px))", padding: 0 }}>
      <AdminPanelHeader title="Copy your new API key" icon="security" />
      <div className="cf-panel-body cf-form-stack">
        <p id="api-new-secret-description" className="cf-panel-copy">
          <strong>{value.name}</strong>: copy this key and store it in your application&apos;s secret manager. Once you dismiss this window, it cannot be viewed again.
        </p>
        <div className="cf-field">
          <label htmlFor="api-new-secret">API key (shown once)</label>
          <input id="api-new-secret" className="cf-input" type={show ? "text" : "password"}
            value={value.secret} readOnly autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true" />
        </div>
        {copyMessage && <AdminFeedback message={copyMessage} />}
        <div className="cf-actions">
          <ClipboardButton value={value.secret} onCopy={setCopyMessage}>Copy API key</ClipboardButton>
          <button type="button" className="cf-button cf-button-small" onClick={() => setShow((previous) => !previous)}
            aria-controls="api-new-secret" aria-pressed={show}>{show ? "Hide API key" : "Show API key"}</button>
          <button type="button" className="cf-button cf-button-primary" onClick={onDismiss}>Dismiss</button>
        </div>
      </div>
    </dialog>
  );
}

function ApiDocs() {
  const docs = useAdminResource<Docs>(keyPath + "/docs");
  const [message, setMessage] = useState<AdminMessage>();
  const data = docs.data;
  return (
    <section className="cf-panel" id="api-developer-documentation" aria-label="API developer documentation">
      <AdminPanelHeader title={data?.title || "Developer documentation"} icon="code" />
      <AdminResult loading={docs.loading} error={docs.error ? "Developer documentation could not be loaded." : undefined}
        reload={docs.reload} empty="Documentation unavailable" icon="code">
        {data && <div className="cf-panel-body cf-form-stack">
          {message && <AdminFeedback message={message} />}
          {data.sections.map((section, index) => <section className="cf-field" key={index}>
            <h3>{section.title}</h3>
            <p className="cf-panel-copy mb-0" style={wrapCode}>{section.body}</p>
          </section>)}
          <h3>Endpoints</h3>
          <AdminTable label="API endpoints" searchFields={["path", "permission"]} filter={{ label: "Method", value: (entry) => entry.method }} rows={data.endpoints.map((entry, index) => ({ ...entry, id: index }))}
            columns={[
              { title: "Method", cell: (entry) => entry.method },
              { title: "Path", layout: "wide", cell: (entry) => <code style={breakText}>{entry.path}</code> },
              { title: "Permission", cell: (entry) => <code style={breakText}>{entry.permission || "Valid key"}</code> },
              { title: "Notes", layout: "wide", cell: (entry) => <span style={breakText}>{entry.notes}</span> }
            ]} />
          {([["Create a draft", data.examples.createDraft], ["Read a post", data.examples.readPost]] as const).map(([label, example]) => {
            if (example == null) return null;
            const snippet = typeof example === "string" ? example : JSON.stringify(example, null, 2);
            return <section className="cf-field" key={label}>
              <h3>{label}</h3>
              <pre className="cf-input mb-0" style={wrapCode}>{snippet}</pre>
              <div className="cf-actions"><ClipboardButton value={snippet} onCopy={setMessage}>Copy example</ClipboardButton></div>
            </section>;
          })}
        </div>}
      </AdminResult>
    </section>
  );
}

function ApiConnectionTest({ view }: { view: ReturnType<typeof permissionView> }) {
  const [testKey, setTestKey] = useState("");
  const [permission, setPermission] = useState("");
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<AdminMessage>();

  async function testConnection(event: FormEvent) {
    event.preventDefault();
    const entered = testKey.trim();
    if (!entered) return;
    setTestKey("");
    setRunning(true);
    setMessage(undefined);
    try {
      // Use the same configured backend as the Admin Panel; never trust editable
      // base URLs, response redirects, or cookies when sending a pasted API key.
      const configured = process.env.NEXT_PUBLIC_API_URL || window.location.origin;
      const endpoint = new URL("/api/v1/connection", configured);
      const loopbackHttp = endpoint.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
      if ((endpoint.protocol !== "https:" && !loopbackHttp) || endpoint.username || endpoint.password) {
        setMessage({ text: "Connection testing requires HTTPS.", error: true });
        return;
      }
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: "Bearer " + entered, "Content-Type": "application/json" },
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify(permission ? { permission } : {})
      });
      if (!response.ok) {
        const failures: Record<number, string> = {
          400: "The connection test request was invalid.",
          401: "The API key is invalid, expired, or revoked.",
          403: "The key cannot use the selected permission.",
          404: "The API connection endpoint is not available.",
          429: "Too many requests. Wait a minute, then test again."
        };
        setMessage({ text: failures[response.status] ?? "The API could not complete the connection test.", error: true });
        return;
      }
      const result = await response.json() as { ok?: boolean };
      if (result.ok !== true) throw new Error("Unexpected connection status.");
      setMessage({
        text: permission ? "Connection verified. The key has the selected permission." : "Connection verified. The API key is active. No content was changed."
      });
    } catch {
      setMessage({ text: "Could not reach the API. Confirm the endpoint is available and try again.", error: true });
    } finally {
      setRunning(false);
    }
  }

  return (
    <section className="cf-panel" aria-label="Test API connection">
      <AdminPanelHeader title="Test Connection" icon="zap" />
      <form onSubmit={testConnection}>
        <fieldset className="cf-panel-body cf-form-stack" disabled={running}>
          <p className="cf-panel-copy">Paste a key to verify its status and, optionally, check one permission. No content is changed. The key is cleared when you submit.</p>
          {message && <AdminFeedback message={message} />}
          <div className="cf-field-pair">
            <div className="cf-field">
              <label htmlFor="api-test-secret">API key</label>
              <AdminPasswordField id="api-test-secret" mode="provider" label="API key" required maxLength={512}
                autoComplete="off" autoCapitalize="none" data-1p-ignore data-lpignore="true"
                value={testKey} onChange={setTestKey} />
            </div>
            <div className="cf-field">
              <label htmlFor="api-test-permission">Required permission (optional)</label>
              <select id="api-test-permission" className={"cf-input "+permissionStyles.permissionSelect} value={permission} onChange={(event) => setPermission(event.target.value)}>
                <option value="">Check key status only</option>
                <ApiPermissionOptions view={view} />
              </select>
            </div>
          </div>
          <div className="cf-actions"><button type="submit" className="cf-button cf-button-primary" disabled={!testKey.trim()}>
            {running ? "Testing connection…" : "Test Connection"}
          </button></div>
        </fieldset>
      </form>
    </section>
  );
}

export function AdminApiManagement() {
  const overview = useAdminResource<Overview>(keyPath);
  const [editor, setEditor] = useState<KeyForm>();
  const [oneTimeKey, setOneTimeKey] = useState<OneTimeKey>();
  const [busy, setBusy] = useState(false);
  const [showDocs, setShowDocs] = useState(false);
  const [message, setMessage] = useState<AdminMessage>();
  const data = overview.data;
  const view = permissionView(data ?? {permissions:[]});
  const formHeading = useRef<HTMLElement>(null);
  const activeEditor = editor ? editor.id ?? "new" : undefined;

  function reveal(newKey: OneTimeResponse) {
    if (!newKey.secret || !newKey.key) throw new Error("Missing one-time key.");
    setOneTimeKey({ name: newKey.key.name, secret: newKey.secret });
  }

  function beginEdit(key?: ApiKey) {
    setMessage(undefined);
    setEditor(key ? { id: key.id, name: key.name, description: key.description ?? "", permissions: [...key.permissions], expiresAt: localDateInput(key.expires_at), originalExpiration: key.expires_at } : emptyForm);
  }

  useEffect(() => {
    if (activeEditor !== undefined) formHeading.current?.focus();
  }, [activeEditor]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editor || busy) return;
    const editing = editor.id !== undefined;
    setMessage(undefined);
    const name = editor.name.trim();
    const selected = normalizePermissions(editor.permissions, view.allowed);
    if (!name || !selected.length) {
      setMessage({ text: "Enter a key name and choose at least one permission.", error: true });
      return;
    }
    if (selected.includes("posts:create") && data?.postFields?.length &&
        (!selected.includes("posts:fields:write:title") || !selected.includes("posts:fields:write:content_html"))) {
      setMessage({ text: "To create drafts, enable Edit for Title and Post body.", error: true });
      return;
    }
    const expiration = editor.expiresAt ? new Date(editor.expiresAt) : null;
    if (expiration && !Number.isFinite(expiration.getTime())) {
      setMessage({ text: "Enter a valid expiration date and time.", error: true });
      return;
    }
    setBusy(true);
    try {
      const unchangedExpiration = editor.id !== undefined && editor.expiresAt === localDateInput(editor.originalExpiration ?? null);
      const expiresAt = unchangedExpiration ? editor.originalExpiration ?? null : expiration?.toISOString() ?? null;
      const body = JSON.stringify({ name, description: editor.description.trim(), permissions: selected, expiresAt });
      if (editing) {
        await adminFetch(keyPath + "/" + encodeURIComponent(String(editor.id)), { method: "PATCH", body });
        setMessage({ text: "API key settings saved." });
      } else {
        reveal(await adminFetch<OneTimeResponse>(keyPath, { method: "POST", body }));
      }
      setEditor(undefined);
      overview.reload();
    } catch {
      setMessage({ text: editing ? "Could not save API key settings. Check the name, permissions and expiration." :
        "Could not create an API key. Check the name, permissions and expiration.", error: true });
    } finally {
      setBusy(false);
    }
  }

  async function keyAction(key: ApiKey, action: "revoke" | "regenerate") {
    if (busy) return;
    const confirmed = window.confirm(action === "revoke"
      ? "Revoke this API key? Applications using it will lose access immediately."
      : "Regenerate this API key? The old secret will stop working immediately.");
    if (!confirmed) return;
    setBusy(true);
    setMessage(undefined);
    const path = keyPath + "/" + encodeURIComponent(String(key.id)) + "/" + action;
    try {
      if (action === "regenerate") {
        reveal(await adminFetch<OneTimeResponse>(path, { method: "POST" }));
      } else {
        await adminFetch(path, { method: "POST" });
        setMessage({ text: "API key revoked." });
      }
      if (editor?.id === key.id) setEditor(undefined);
      overview.reload();
    } catch {
      setMessage({ text: action === "revoke" ? "Could not revoke this API key." : "Could not regenerate this API key.", error: true });
    } finally {
      setBusy(false);
    }
  }

  return <div className="cf-panel-stack">
    <section className="cf-panel" aria-label="API key management">
      <AdminPanelHeader title="API Management" description="Manage credentials for external applications that access your CMS." icon="security"
        action={data ? <button type="button" className="cf-button cf-button-primary" disabled={busy || Boolean(oneTimeKey)} onClick={() => beginEdit()}>Create API Key</button> : undefined} />
      {message && <div className="cf-panel-body"><AdminFeedback message={message} /></div>}
      <AdminResult {...overview} error={overview.error ? "API keys are available to administrators only. If you are an administrator, try again." : undefined}
        empty="API key management is unavailable" icon="security">
        {data && <div className="cf-panel-body cf-form-stack">
          <div className="cf-field">
            <label htmlFor="cms-api-base-url">API Base URL</label>
            <input id="cms-api-base-url" className="cf-input" value={data.baseUrl} readOnly spellCheck={false} />
          </div>
          <div className="cf-actions">
            <ClipboardButton value={data.baseUrl} onCopy={setMessage}>Copy API Base URL</ClipboardButton>
            <button type="button" className="cf-button cf-button-small" aria-expanded={showDocs}
              aria-controls="api-developer-documentation" onClick={() => setShowDocs((previous) => !previous)}>
              {showDocs ? "Hide API Documentation" : "API Documentation"}
            </button>
            <button type="button" className="cf-button cf-button-small" onClick={overview.reload} disabled={busy}>Refresh</button>
          </div>

          {editor && <section className="cf-panel" tabIndex={-1} ref={formHeading} aria-label={editor.id === undefined ? "Create API key" : "Edit API key"}>
            <AdminPanelHeader title={editor.id === undefined ? "Create API Key" : "Edit API Key"} icon="security" />
            <form onSubmit={save}>
              <fieldset className="cf-panel-body cf-form-stack" disabled={busy}>
                <div className="cf-field-pair">
                  <div className="cf-field">
                    <label htmlFor="cms-api-key-name">Key name</label>
                    <input id="cms-api-key-name" className="cf-input" value={editor.name} required maxLength={100}
                      onChange={(event) => setEditor({ ...editor, name: event.target.value })} />
                  </div>
                  <div className="cf-field">
                    <label htmlFor="cms-api-key-expiry">Expires (optional, local time)</label>
                    <input id="cms-api-key-expiry" type="datetime-local" className="cf-input" value={editor.expiresAt}
                      onChange={(event) => setEditor({ ...editor, expiresAt: event.target.value })} />
                  </div>
                </div>
                <div className="cf-field">
                  <label htmlFor="cms-api-key-description">Description</label>
                  <textarea id="cms-api-key-description" className="cf-input" rows={3} maxLength={500} value={editor.description}
                    onChange={(event) => setEditor({ ...editor, description: event.target.value })} />
                </div>
                <ApiPermissionsPicker data={data} selected={editor.permissions}
                  onChange={permissions=>setEditor(prior=>prior ? {...prior,permissions} : prior)} />
                <div className="cf-actions">
                  <button type="submit" className="cf-button cf-button-primary">{busy ? "Saving…" : "Save API Key"}</button>
                  <button type="button" className="cf-button" onClick={() => setEditor(undefined)}>Cancel</button>
                </div>
              </fieldset>
            </form>
          </section>}

          {data.keys.length ? <AdminTable label="API keys" searchFields={["name"]} filter={{ label: "Status", value: (key) => key.status }} rows={data.keys.map((item, index) => ({ ...item, id: index, keyId: item.id }))}
            columns={[
              { title: "Key", layout: "wide", cell: (item) => <div style={breakText}><strong>{item.name}</strong>
                {item.description && <p className="cf-field-hint mb-0">{item.description}</p>}
                <small className="cf-field-hint">ID: {item.keyId}</small></div> },
              { title: "Permissions", layout: "wide", cell: (item) => <ApiPermissionSummary view={view} permissions={item.permissions} /> },
              { title: "Status", cell: (item) => <AdminStatus value={item.status} /> },
              { title: "Created", cell: (item) => dateLabel(item.created_at, "Unavailable") },
              { title: "Expires", cell: (item) => dateLabel(item.expires_at, "Never") },
              { title: "Last used", cell: (item) => dateLabel(item.last_used_at, "Never") },
              { title: "Actions", layout: "actions", cell: (item) => item.status !== "revoked" ? <div className="cf-actions">
                <button type="button" className="cf-button cf-button-small" disabled={busy || Boolean(oneTimeKey)}
                  aria-label={"Edit " + item.name} onClick={() => beginEdit({ ...item, id: item.keyId })}>Edit</button>
                <button type="button" className="cf-button cf-button-small" disabled={busy || Boolean(oneTimeKey) || item.status === "expired"}
                  aria-label={"Regenerate " + item.name} onClick={() => void keyAction({ ...item, id: item.keyId }, "regenerate")}>Regenerate</button>
                <button type="button" className="cf-button cf-button-small" disabled={busy || Boolean(oneTimeKey)}
                  aria-label={"Revoke " + item.name} onClick={() => void keyAction({ ...item, id: item.keyId }, "revoke")}>Revoke</button>
              </div> : <span className="cf-field-hint">Revoked {dateLabel(item.revoked_at, "")}</span> }
            ]} /> : <p className="cf-panel-copy">No API keys have been created.</p>}
        </div>}
      </AdminResult>
    </section>

    {data && <ApiConnectionTest view={view} />}
    {data && <section className="cf-panel" aria-label="API activity logs">
      <AdminPanelHeader title="API Activity" description="Recent requests and safe error summaries." icon="activity" />
      <div className="cf-panel-body">
        {data.activity.length ? <AdminTable label="API activity logs" rows={data.activity.map((item, index) => ({ ...item, id: index }))}
          columns={[
            { title: "Key ID", cell: (item) => <span style={breakText}>{item.key_id ?? "Unknown"}</span> },
            { title: "Timestamp", cell: (item) => dateLabel(item.created_at, "Unavailable") },
            { title: "Method", cell: (item) => item.method },
            { title: "Endpoint", layout: "wide", cell: (item) => <code style={breakText}>{safeLogText(item.endpoint.split(/[?#]/)[0] ?? "")}</code> },
            { title: "Status", cell: (item) => item.status_code },
            { title: "Duration", cell: (item) => item.duration_ms + " ms" },
            { title: "Error", layout: "wide", cell: (item) => <span style={breakText}>{safeLogText(item.error_summary) || "—"}</span> }
          ]} /> : <p className="cf-panel-copy">No API requests have been recorded.</p>}
      </div>
    </section>}
    {showDocs && <ApiDocs />}
    {oneTimeKey && <OneTimeKeyDialog value={oneTimeKey} onDismiss={() => setOneTimeKey(undefined)} />}
  </div>;
}
