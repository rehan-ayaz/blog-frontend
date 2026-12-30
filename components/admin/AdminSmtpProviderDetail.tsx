"use client";

import Link from "next/link";
import AdminPasswordField from "./AdminPasswordField";
import { useEffect, useState, type FormEvent } from "react";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, type AdminMessage } from "@/components/admin/AdminPage";
import { smtpAdminRequest } from "./smtp-admin-request";
import { smtpProviderCatalog } from "./smtp-provider-catalog";

type Transport = "smtp" | "resend-api" | "oauth";
type Settings = {
  host: string; port: number; username: string; fromEmail: string; fromName: string;
  hasPassword: boolean; configured: boolean; verified: boolean; testAccepted: boolean; canActivate?: boolean;
  region: string; transport: Transport;
};
type Region = { id: string; label: string; host: string; username?: string };
type Detail = {
  settings: Settings; active: boolean; activeDraft?: boolean;
  schema: { transportOptions: Transport[]; regions: Region[]; editableHost: boolean; ports?: number[]; fixedUsername?: string };
  testRecipient: string;
  oauth?: { available: boolean; connected: boolean; startPath?: string; disconnectPath?: string };
};
type Action = "save" | "verify" | "test" | "activate" | "deactivate" | "disconnect";
const transportLabels: Record<Transport, string> = { smtp: "SMTP", "resend-api": "Resend API", oauth: "OAuth" };
const messages: Record<Action, string> = {
  save: "Provider settings saved.",
  verify: "Connection and authentication verified. No email was sent.",
  test: "The provider accepted the test email. Check your inbox; acceptance does not confirm delivery.",
  activate: "This provider is now the active sender.",
  deactivate: "This provider is no longer the active sender.",
  disconnect: "Mailbox authorization disconnected."
};
const errors: Record<Action, string> = {
  save: "Could not save this provider. Check the required fields.",
  verify: "Could not verify authentication. Check the credentials, provider region, and permitted sender.",
  test: "The test was not confirmed as accepted. Check the authorized recipient and sender and review your provider’s activity before retrying.",
  activate: "Could not activate this provider. Verify its connection and get an accepted test email first.",
  deactivate: "Could not disable the active sender. Try again.",
  disconnect: "Could not disconnect the mailbox. Disable it as the active sender before disconnecting."
};

const smtpApi = "/api/admin/settings/smtp/providers/";
const oauthApi = "/api/admin/settings/smtp/oauth/";

function oauthEndpoint(id: string, action: "start" | "disconnect", path?: string) {
  const expected = oauthApi + id + "/" + action;
  if (id !== "gmail" && id !== "outlook") return;
  return path === undefined || path === expected ? expected : undefined;
}

function trustedAuthorizationUrl(value: string, id: string) {
  if (!URL.canParse(value)) return;
  const url = new URL(value);
  if (url.username || url.password || url.port || url.protocol !== "https:") return;
  if (id === "gmail" && url.origin === "https://accounts.google.com" && url.pathname === "/o/oauth2/v2/auth") return url.href;
  if (id === "outlook" && url.origin === "https://login.microsoftonline.com" && /^\/[A-Za-z0-9._-]+\/oauth2\/v2\.0\/authorize$/.test(url.pathname)) return url.href;
}

export function AdminSmtpProviderDetail({ providerId }: { providerId: string }) {
  const provider = smtpProviderCatalog.find(({ id }) => id === providerId)!;
  const endpoint = smtpApi + provider.id;
  const [detail, setDetail] = useState<Detail>();
  const [loadError, setLoadError] = useState("");
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<Action | "connect">();
  const [confirm, setConfirm] = useState<"test" | "activate" | "deactivate" | "disconnect">();
  const [message, setMessage] = useState<AdminMessage>();

  async function load() {
    setLoadError("");
    try { setDetail(await smtpAdminRequest<Detail>(endpoint)); }
    catch { setLoadError("Provider settings could not be loaded."); }
  }
  useEffect(() => { void load(); /* The page remounts when the provider ID changes. */ }, [endpoint]);

  useEffect(() => {
    const callback = new URLSearchParams(window.location.search).get("oauth");
    if (callback === "connected") setMessage({ text: "Mailbox authorization completed. Verify it and send a test before activating." });
    if (callback === "failed" || callback === "declined") setMessage({ text: "Mailbox authorization was not completed. You can start again.", error: true });
  }, []);

  async function connect() {
    if (!detail?.oauth?.available || busy || dirty) return;
    const path = oauthEndpoint(provider.id, "start", detail.oauth.startPath);
    if (!path) return;
    setBusy("connect");
    setMessage(undefined);
    try {
      const response = await smtpAdminRequest<{ authorizationUrl: string }>(path, { method: "POST" });
      const url = trustedAuthorizationUrl(response.authorizationUrl, provider.id);
      if (!url) throw new Error("Invalid provider authorization URL");
      window.location.assign(url);
    } catch {
      setMessage({ text: "Could not start mailbox authorization. Check your provider setup and try again.", error: true });
    } finally {
      setBusy(undefined);
    }
  }

  function update(change: Partial<Settings>) {
    setDetail((current) => current ? { ...current, settings: { ...current.settings, ...change } } : current);
    setDirty(true);
    setConfirm(undefined);
    setMessage(undefined);
  }

  async function act(action: Action) {
    if (!detail || busy || (action !== "save" && dirty)) return;
    setBusy(action);
    setConfirm(undefined);
    setMessage(undefined);
    const { host, port, username, fromName, fromEmail, transport, region } = detail.settings;
    try {
      if (action === "save") {
        const response = await smtpAdminRequest<Detail>(endpoint, {
          method: "PUT",
          redirect: "error",
          body: JSON.stringify({ host, port, username, fromName, fromEmail, transport, region,
            ...(!clearPassword && password ? { password } : {}), ...(clearPassword ? { clearPassword: true } : {}) })
        });
        setDetail({ ...detail, ...response });
        await load();
        setPassword("");
        setClearPassword(false);
        setDirty(false);
      } else {
        const path = action === "disconnect" ? oauthEndpoint(provider.id, "disconnect", detail.oauth?.disconnectPath) : endpoint + "/" + action;
        if (!path) throw new Error("OAuth action unavailable");
        const response = await smtpAdminRequest<{ accepted?: boolean; testAccepted?: boolean; verified?: boolean }>(path, { method: "POST" });
        if ((action === "test" && (response.accepted === false || response.testAccepted === false)) || (action === "verify" && response.verified === false)) {
          setMessage({ text: errors[action], error: true });
          await load();
          return;
        }
        await load();
      }
      setMessage({ text: messages[action] });
    } catch {
      setMessage({ text: errors[action], error: true });
    } finally {
      setBusy(undefined);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    void act("save");
  }

  const { settings, schema, active, activeDraft, oauth, testRecipient } = detail ?? {};
  const isSmtp = settings?.transport === "smtp";
  const isOAuth = settings?.transport === "oauth";
  const isResendApi = settings?.transport === "resend-api";
  const region = schema?.regions.find((item) => item.id === settings?.region);
  const hasSavedDraft = active === true && activeDraft === false;
  const fixedUsername = region?.username ?? schema?.fixedUsername;
  const editableHost = schema?.editableHost && !region?.host;
  const start = oauthEndpoint(provider.id, "start", oauth?.startPath);
  const disconnect = oauthEndpoint(provider.id, "disconnect", oauth?.disconnectPath);
  const status = hasSavedDraft ? "Active sender with a saved draft" : active ? "Active" : isOAuth && !oauth?.available ? "Not available" :
    settings?.testAccepted ? "Verified; test accepted" : settings?.verified ? "Verified" : settings?.configured ? "Saved" : "Not set up";

  return <div className="cf-workspace">
    <AdminPageHeader title={provider.name} description="Set up and verify one email provider. Saving does not switch the active sender."
      actions={<Link href="/admin/setting?tab=smtp" className="cf-button cf-button-small">Back to SMTP providers</Link>} />
    <section className="cf-panel" aria-label={provider.name + " provider settings"}>
      <AdminPanelHeader title="Provider settings" icon="gear" />
      {!settings || !schema ? <AdminResult loading={!loadError} error={loadError} reload={() => void load()} empty="Provider settings unavailable." icon="gear">{null}</AdminResult> :
        <div className="cf-panel-body cf-form-stack">
          <p className="cf-field-hint">{provider.setup} <a href={provider.documentation} target="_blank" rel="noopener noreferrer">Official setup guide</a></p>
          <p role="status"><strong>Status:</strong> {status}</p>
          {loadError && <AdminFeedback message={{ text: "Could not reload provider status. Reload the page to verify the result.", error: true }} />}
          {message && <AdminFeedback message={message} />}
          {active && <p className="cf-field-hint">This is the current sender. Saving edits only changes the draft. The active configuration stays in use until you activate the verified draft.</p>}
          <form className="cf-form-stack" onSubmit={save}>
            <fieldset className="cf-form-stack" disabled={Boolean(busy) || (isOAuth && !oauth?.available)}>
              {schema.transportOptions.length > 1 && <label className="cf-field"><span>Transport</span>
                <select className="cf-input" value={settings.transport} onChange={(event) => {
                  const transport = event.currentTarget.value as Transport;
                  setPassword(""); setClearPassword(false); update({ transport });
                }}>
                  {schema.transportOptions.map((value) => <option key={value} value={value}>{transportLabels[value]}</option>)}
                </select>
              </label>}
              {isSmtp && <>
                {schema.regions.length > 0 && <label className="cf-field"><span>Server region / account type</span>
                  <select className="cf-input" value={settings.region} onChange={(event) => {
                    const current = schema.regions.find((item) => item.id === event.currentTarget.value);
                    if (!current) return;
                    setPassword(""); setClearPassword(false);
                    update({ region: current.id, host: current.host || (schema.editableHost && !region?.host ? settings.host : ""), username: current.username ?? (region?.username ? "" : settings.username) });
                  }}>
                    {schema.regions.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                  </select>
                </label>}
                <div className="cf-field-pair">
                  <label className="cf-field"><span>SMTP hostname</span>
                    <input className="cf-input" value={settings.host} readOnly={!editableHost} maxLength={253} autoComplete="off"
                      placeholder="smtp.example.com" onChange={(event) => update({ host: event.currentTarget.value })} />
                  </label>
                  <label className="cf-field"><span>Port and security</span>
                    <select className="cf-input" value={settings.port} onChange={(event) => update({ port: Number(event.currentTarget.value) })}>
                      {(schema.ports ?? [587, 465, 2525]).map((port) => <option key={port} value={port}>{port} · {port === 465 ? "TLS" : "STARTTLS"}</option>)}
                    </select>
                  </label>
                </div>
              </>}
              {!isOAuth && <div className="cf-field-pair">
                {isSmtp && <label className="cf-field"><span>SMTP username</span>
                  <input className="cf-input" value={fixedUsername ?? settings.username} readOnly={Boolean(fixedUsername)}
                    maxLength={254} autoComplete="off" onChange={(event) => update({ username: event.currentTarget.value })} />
                </label>}
                <div className="cf-field"><label htmlFor="smtp-provider-password">{provider.secretLabel ?? "SMTP password"}</label>
                  <AdminPasswordField id="smtp-provider-password" mode="provider" label={provider.secretLabel ?? "SMTP password"} value={password}
                    disabled={clearPassword} autoComplete="off" placeholder={settings.hasPassword ? "Saved securely. Leave blank to keep." : undefined}
                    maxLength={512} onChange={(value) => { setPassword(value); update({}); }} />
                </div>
                {settings.hasPassword && <label className="cf-check"><input className="cf-check-input" type="checkbox" checked={clearPassword}
                  onChange={(event) => { setClearPassword(event.currentTarget.checked); if (event.currentTarget.checked) setPassword(""); update({}); }} /> Remove saved credential on save</label>}
              </div>}
              <div className="cf-field-pair">
                <label className="cf-field"><span>From email</span>
                  <input className="cf-input" type="email" value={settings.fromEmail} maxLength={254}
                    onChange={(event) => update({ fromEmail: event.currentTarget.value })} />
                  <small className="cf-field-hint">Use a sender approved by the provider. Set up SPF, DKIM, and DMARC for your domain before production use.</small>
                </label>
                <label className="cf-field"><span>From name</span>
                  <input className="cf-input" value={settings.fromName} maxLength={100} onChange={(event) => update({ fromName: event.currentTarget.value })} />
                </label>
              </div>
              <div className="cf-actions">
                <button className="cf-button cf-button-primary" type="submit" disabled={!dirty && (!settings.configured || settings.verified)}>{busy === "save" ? "Saving…" : "Save settings"}</button>
              </div>
            </fieldset>
          </form>
          {isOAuth && <section aria-label="Mailbox authorization" className="cf-form-stack">
            {!oauth?.available ? <p className="cf-field-hint">OAuth is not configured on this server. No password can be saved for this provider.</p> :
              <div className="cf-actions">
                {oauth.connected && <span>Mailbox authorized.</span>}
                {!active && start && <button className="cf-button" disabled={dirty || Boolean(busy)} type="button" onClick={() => void connect()}>{busy === "connect" ? "Starting authorization…" : oauth.connected ? "Reconnect mailbox" : "Authorize mailbox"}</button>}
                {!active && oauth.connected && disconnect && <button className="cf-button" disabled={dirty || Boolean(busy)} type="button" onClick={() => setConfirm("disconnect")}>Disconnect mailbox</button>}
              </div>}
          </section>}
          {isResendApi && <p className="cf-field-hint">Send a test to your admin address to verify the Resend API key and sender. This HTTPS connection does not use an SMTP port.</p>}
          <div className="cf-actions">
            {!isResendApi && <button type="button" className="cf-button" disabled={dirty || Boolean(busy) || !settings.configured || (isOAuth && !oauth?.connected)} onClick={() => void act("verify")}>{busy === "verify" ? "Verifying…" : "Verify connection"}</button>}
            <button type="button" className="cf-button" disabled={dirty || Boolean(busy) || (isResendApi ? !settings.configured : !settings.verified) || !testRecipient} onClick={() => setConfirm("test")}>{busy === "test" ? "Sending test…" : "Send test email"}</button>
            {active &&
              <button type="button" className="cf-button cf-button-danger" disabled={dirty || Boolean(busy)} onClick={() => setConfirm("deactivate")}>Disable active sender</button>}
            {(!active || hasSavedDraft) && <button type="button" className="cf-button" disabled={dirty || Boolean(busy) || settings.canActivate === false || !settings.verified || !settings.testAccepted} onClick={() => setConfirm("activate")}>Activate provider</button>}
          </div>
          {confirm && <div className="cf-form-stack border rounded p-3" role="group" aria-label="Confirm email provider action">
            {confirm === "test" ? <p>Send a fixed test email to your signed-in admin address, <strong>{testRecipient}</strong>?</p>
              : confirm === "activate" ? <p>Make {provider.name} the active sender for future form notifications?</p>
              : confirm === "deactivate" ? <p>Disable this active sender? Form submissions will still be saved. No other provider will be activated automatically.</p>
              : <p>Disconnect the authorized mailbox from this provider?</p>}
            <div className="cf-actions">
              <button type="button" className="cf-button cf-button-primary" onClick={() => void act(confirm)}>{confirm === "test" ? "Confirm send" : "Confirm"}</button>
              <button type="button" className="cf-button" onClick={() => setConfirm(undefined)}>Cancel</button>
            </div>
          </div>}
        </div>}
    </section>
  </div>;
}
