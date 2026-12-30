"use client";

import { AdminMonacoEditor } from "@/components/admin/AdminMonacoEditor";

import { useState, type FormEvent, type ReactNode } from "react";
import { defaultWebsiteSettings, extractVerificationToken, isGoogleVerificationFile, websitePosition, websiteSettings, type WebsiteSettings } from "@/backend/src/google/website-contracts";
import type { GoogleIntegrationSummary } from "@/backend/src/google/contracts";
import { adminFetch } from "@/lib/admin-api";
import { AdminFeedback, AdminPanelHeader, AdminStatus, type AdminMessage } from "./AdminPage";
import { AdminOutlineIcon } from "./AdminIcons";
import { GoogleCredentialField } from "./GoogleCredentialField";

const positions = { sidebar: "Sidebar", article_start: "Before Content", article_inline: "In Content", article_end: "After Content", footer: "Footer" };


function Field({ label, value, onChange, type = "text", help }: { label: string; value: string | number; onChange: (value: string) => void; type?: string; help?: string }) {
  return <label className="cf-field"><span>{label}</span><input className="cf-input" type={type} value={value} onChange={(event) => onChange(event.currentTarget.value)} />{help && <small>{help}</small>}</label>;
}

function Toggle({ label, checked, change }: { label: string; checked: boolean; change: (value: boolean) => void }) {
  return <label className="cf-check"><input type="checkbox" className="cf-check-input" checked={checked} onChange={(event) => change(event.currentTarget.checked)} /> {label}</label>;
}

function Choice({ label, value, options, change }: { label: string; value: string; options: Record<string, string>; change: (value: string) => void }) {
  return <label className="cf-field"><span>{label}</span><select className="cf-input" value={value} onChange={(event) => change(event.currentTarget.value)}>
    {Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
  </select></label>;
}

const searchMethods = {
  file: "HTML File Upload", meta: "HTML Meta Tag", dns: "DNS Record", ga4: "Google Analytics", gtm: "Google Tag Manager"
} as const;
const gaMethods = { direct: "Google Tag", gtm: "Google Tag Manager", cms: "ContentFlow CMS" } as const;

function MethodPicker<T extends string>({ label, value, items, change }: { label: string; value: T; items: Record<T, string>; change: (value: T) => void }) {
  return <Choice label={label} value={value} options={items} change={(method) => change(method as T)} />;
}

type AdSettings = Extract<WebsiteSettings, { service: "ad_manager" }>;
type Ad = AdSettings["placements"][number];
type Size = { width: number; height: number };

function SizeField({ label, initial, change }: { label: string; initial: Size[]; change: (value: Size[]) => void }) {
  const [value, setValue] = useState(initial.map(({ width, height }) => `${width}x${height}`).join(", "));
  return <Field label={label} value={value} help="Separate sizes with commas, for example 300x250, 320x50." onChange={(input) => {
    setValue(input);
    change(input.trim() ? input.split(",").map((entry) => {
      const match = /^(\d+)x(\d+)$/i.exec(entry.trim());
      return { width: match ? Number(match[1]) : 0, height: match ? Number(match[2]) : 0 };
    }) : []);
  }} />;
}

function AdUnits({ config, replace }: { config: AdSettings; replace: (data: WebsiteSettings) => void }) {
  function save(items: Ad[]) {
    replace({ ...config, placements: items });
  }
  const add = () => {
    const id = `placement-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${config.placements.length}`}`;
    const common = { id, name: "", enabled: true, position: "sidebar" as const, paragraph: 2, pages: [], device: "both" as const };
    save([...config.placements, { ...common, path: "", containerId: `google-ad-${id.slice(-16)}`, desktop: [], tablet: [], mobile: [] }]);
  };
  return <div className="cf-form-stack">
    {config.placements.map((item) => {
      const update = (patch: Partial<Ad>) => save(config.placements.map((entry) => entry.id === item.id ? { ...entry, ...patch } : entry));
      return <div key={item.id} className="cf-faq-entry cf-form-stack">
        <div className="cf-field-grid">
          <Field label="Ad Unit Name" value={item.name} onChange={(name) => update({ name })} />
          <GoogleCredentialField label="Ad Unit Path" value={item.path} change={(path) => update({ path })} />
          <GoogleCredentialField label="Container ID" value={item.containerId} help="Use a unique ID starting with google-ad-." change={(containerId) => update({ containerId })} />
          {(["desktop", "tablet", "mobile"] as const).map((screen) => <SizeField key={screen} label={`${screen[0]?.toUpperCase()}${screen.slice(1)} Ad Sizes`} initial={item[screen]} change={(value) => update({ [screen]: value })} />)}
          <Choice label="Placement Location" value={item.position} options={positions} change={(position) => update({ position: websitePosition.parse(position) })} />
          {item.position === "article_inline" && <Field label="Insert After Paragraph" type="number" value={item.paragraph} onChange={(paragraph) => update({ paragraph: Number(paragraph) })} />}
          <Choice label="Device Visibility" value={item.device} options={{ both: "Both", desktop: "Desktop", mobile: "Mobile" }} change={(device) => update({ device: device as Ad["device"] })} />
          <label className="cf-field"><span>Page Targeting</span><textarea className="cf-input" rows={2} defaultValue={item.pages.join("\n")} onChange={(event) => update({ pages: event.currentTarget.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) })} />
            <small>Leave blank for all supported pages, or enter one homepage, article, or category path per line.</small></label>
        </div>
        <Toggle label="Enable Placement" checked={item.enabled} change={(enabled) => update({ enabled })} />
        <div><button type="button" className="cf-button cf-button-small cf-button-danger" onClick={() => { if (window.confirm("Remove this ad placement when settings are saved?")) save(config.placements.filter((entry) => entry.id !== item.id)); }}><AdminOutlineIcon name="trash" size={15} /> Remove Placement</button></div>
      </div>;
    })}
    <div><button type="button" className="cf-button cf-button-small" onClick={add} disabled={config.placements.length >= 30}><AdminOutlineIcon name="plus" size={16} /> Add Placement</button></div>
  </div>;
}

export function GoogleWebsiteSettings({ item, reload, children }: { item: GoogleIntegrationSummary; reload: () => void; children: ReactNode }) {
  const [draft, setDraft] = useState(() => item.websiteSettings ?? defaultWebsiteSettings(item.service));
  const [feedback, setFeedback] = useState<AdminMessage>();
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState(item.websiteCheck);
  const [updated, setUpdated] = useState(item.websiteUpdatedAt);
  const [saved, setSaved] = useState(item.websiteSettings);
  const savedEnabled = Boolean(saved?.enabled);
  const [editing, setEditing] = useState(!saved?.enabled && !(item.enabled && item.connection?.status === "connected"));
  const [verification, setVerification] = useState(draft.service === "search_console" ? draft.token : "");
  const [fileError, setFileError] = useState("");
  const savedMethod = saved?.service === "search_console" ? saved.method : undefined;
  const endpoint = `/api/admin/google/${item.service}`;
  const tags = draft.service === "search_console" ? extractVerificationToken(verification) : "";

  async function save(event: FormEvent) {
    event.preventDefault();
    if (draft.service === "search_console" && draft.method === "file" && fileError) return;
    const parsed = websiteSettings.safeParse(draft.service === "search_console" ? { ...draft, token: tags } : draft);
    if (!parsed.success) {
      setFeedback({ text: parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join(" "), error: true });
      return;
    }
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = await adminFetch<{ updatedAt: string }>(`${endpoint}/settings`, { method: "PUT", body: JSON.stringify(parsed.data) });
      setUpdated(result.updatedAt);
      setSaved(parsed.data);
      setDraft(parsed.data);
      setEditing(!parsed.data.enabled);
      setCheck(null);
      setFeedback({ text: "Website settings saved." });
    } catch (error) { setFeedback({ text: error instanceof Error ? error.message : "Unable to save settings.", error: true }); }
    finally { setBusy(false); }
  }

  async function verify() {
    setBusy(true);
    setFeedback(undefined);
    try { setCheck(await adminFetch<NonNullable<GoogleIntegrationSummary["websiteCheck"]>>(`${endpoint}/check-website`, { method: "POST", body: "{}" })); }
    catch (error) { setFeedback({ text: error instanceof Error ? error.message : "Unable to check the website.", error: true }); }
    finally { setBusy(false); }
  }

  async function readGoogleFile(file: File) {
    if (draft.service !== "search_console") return;
    try {
      if (file.size > 128) throw new Error();
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.some((byte) => byte > 127)) throw new Error();
      const fileBody = new TextDecoder().decode(bytes);
      if (!isGoogleVerificationFile(file.name, fileBody)) throw new Error();
      setDraft((current) => current.service === "search_console" && current.method === "file" ? { ...current, filename: file.name, fileBody } : current);
      setFileError("");
    } catch { setFileError("Choose the original, unmodified HTML verification file from Google Search Console."); }
  }

  async function applySavedOAuth() {
    if (!window.confirm("Switch website publishing back to the saved OAuth configuration?")) return;
    setBusy(true);
    try { await adminFetch(`${endpoint}/website-settings`, { method: "DELETE" }); reload(); }
    catch (error) { setFeedback({ text: error instanceof Error ? error.message : "Unable to switch configurations.", error: true }); }
    finally { setBusy(false); }
  }

  function resetEditor() {
    const next = saved ?? defaultWebsiteSettings(item.service);
    setDraft(next);
    setVerification(next.service === "search_console" ? next.token : "");
    setFileError("");
    setEditing(false);
  }

  return <section className="cf-panel" aria-label="Website settings">
    <AdminPanelHeader title="Website Setup" icon="gear" action={!editing && <button type="button" className="cf-button cf-button-small" onClick={() => setEditing(true)}>Edit Setup</button>} />
    <div className="cf-panel-body cf-form-stack">
      <div className="cf-actions">
        <AdminStatus value={savedEnabled ? "configured" : !saved && item.enabled && item.connection?.status === "connected" ? "connected" : "disabled"} />
        {updated && <span className="cf-list-count">Last updated {new Date(updated).toLocaleString()}</span>}
      </div>
      {feedback && <AdminFeedback message={feedback} />}
      {!editing ? <>
        {saved?.service === "search_console" && <>
          <p className="cf-list-count">{searchMethods[saved.method]} · {saved.propertyUrl}</p>
          {saved.method === "file" && saved.filename && <GoogleCredentialField key="verification-file" label="Verification File" value={saved.filename} />}
          {(saved.method === "meta" || (saved.method === "dns" && saved.dnsType !== "cname")) && saved.token &&
            <GoogleCredentialField key="verification-token" label="Verification Token" value={saved.token} />}
          {saved.method === "dns" && saved.dnsType === "cname" && saved.dnsTarget && <GoogleCredentialField label="CNAME Target" value={saved.dnsTarget} />}
          <div className="cf-actions">
            <AdminStatus value={check?.status ?? "not tested"} />
            <button type="button" className="cf-button" disabled={busy || !savedEnabled} onClick={() => void verify()}>{saved.method === "ga4" || saved.method === "gtm" ? "Check CMS Setup" : "Check Verification Record"}</button>
            <a className="cf-button" href="https://search.google.com/search-console" target="_blank" rel="noreferrer">Open Search Console</a>
          </div>
        </>}
        {saved?.service === "ga4" && <>
          {saved.measurementId && <GoogleCredentialField key="measurement-id" label="Measurement ID" value={saved.measurementId} />}
          {saved.useGtm && saved.gtmId && <GoogleCredentialField key="analytics-gtm" label="Google Tag Manager Container ID" value={saved.gtmId} />}
        </>}
        {saved?.service === "ad_manager" && <>
          {saved.networkCode && <GoogleCredentialField key="network-code" label="Network Code" value={saved.networkCode} />}
          {saved.deployment === "gtm" && saved.gtmId && <GoogleCredentialField key="manager-gtm" label="GTM Container ID" value={saved.gtmId} />}
        </>}
      </> : <form className="cf-form-stack" onSubmit={save}>
      <fieldset className="cf-form-stack" disabled={busy}>
        <Toggle label={`Enable ${{ search_console: "Search Console", ga4: "Google Analytics 4", adsense: "Google AdSense", ad_manager: "Google Ad Manager" }[draft.service]}`} checked={draft.enabled} change={(enabled) => setDraft({ ...draft, enabled })} />
        {draft.service === "search_console" && <>
          <MethodPicker label="Ownership verification method" value={draft.method} items={{ file: searchMethods.file, meta: searchMethods.meta, dns: searchMethods.dns,
            ...(savedMethod === "ga4" || savedMethod === "gtm" ? { [savedMethod]: searchMethods[savedMethod] } : {}) } as Record<keyof typeof searchMethods, string>}
            change={(method) => { setFileError(""); setDraft({ ...draft, method }); }} />
          <Field label="Website Property URL" type="url" value={draft.propertyUrl} help="Use this deployment’s root URL. For a Domain property, follow Google’s DNS method." onChange={(propertyUrl) => setDraft({ ...draft, propertyUrl })} />
          {draft.method === "file" && <div className="cf-google-method-help cf-form-stack">
            <label className="cf-field"><span>Google HTML verification file</span><input className="cf-input" type="file" accept=".html" onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void readGoogleFile(file); event.currentTarget.value = ""; }} /></label>
            {fileError && <AdminFeedback message={{ text: fileError, error: true }} />}
            {draft.filename && <><GoogleCredentialField label="Verification File" value={draft.filename} />
              <div><button className="cf-button cf-button-small" type="button" onClick={() => { setFileError(""); setDraft({ ...draft, filename: "", fileBody: "" }); }}>Remove file</button></div></>}
            <small>Download the file from Search Console without modifying it. Save and enable this method to publish it at the exact root path Google provides.</small>
          </div>}
          {(draft.method === "meta" || (draft.method === "dns" && draft.dnsType !== "cname")) && <GoogleCredentialField key={draft.method}
            label={draft.method === "meta" ? "Google Meta Tag or Token" : "Google TXT Record or Token"} value={verification} change={setVerification} />}
          {draft.method === "dns" && <div className="cf-google-method-help cf-form-stack">
            <Choice label="DNS Record Type" value={draft.dnsType ?? "txt"} options={{ txt: "TXT", cname: "CNAME" }} change={(value) => setDraft({ ...draft, dnsType: value === "cname" ? "cname" : "txt", dnsHostname: "" })} />
            <Field label="DNS Record Hostname" value={draft.dnsHostname ?? ""} help={draft.dnsType === "cname" ? "Enter the complete host name Google provided." : "Leave blank to check the website hostname, or enter the parent domain in Search Console."} onChange={(dnsHostname) => setDraft({ ...draft, dnsHostname })} />
            {draft.dnsType === "cname" ? <GoogleCredentialField label="CNAME Target" value={draft.dnsTarget ?? ""} change={(dnsTarget) => setDraft({ ...draft, dnsTarget })} />
              : tags && <GoogleCredentialField label="DNS Record Value" value={`google-site-verification=${tags}`} />}
            <small>Publish the exact DNS record at your DNS provider. This panel checks the published record but doesn’t change your DNS.</small>
          </div>}
          {(draft.method === "ga4" || draft.method === "gtm") && <div className="cf-google-method-help cf-form-stack">
            <small>{draft.method === "ga4" ? "Use a directly installed Google tag and the same Google account with Edit access to Analytics." : "Use a published GTM container and a Google account with sufficient permissions. Google expects the script in the head and a noscript iframe just after the opening body tag."}</small>
            <small>ContentFlow keeps tracking behind consent. The check below reports CMS setup readiness only, not whether Google’s crawler can see tracking code. If Google cannot detect the tag, use the HTML file, meta tag, or DNS instead. Don’t bypass consent.</small>
          </div>}
          <small>After setup, select Verify in <a href="https://search.google.com/search-console" target="_blank" rel="noreferrer">Google Search Console</a>. Only Google can confirm ownership.</small>
        </>}
        {draft.service === "ga4" && <>
          <MethodPicker label="Analytics installation method" value={draft.method ?? (draft.useGtm ? "gtm" : "direct")} items={gaMethods}
            change={(method) => setDraft({ ...draft, method, useGtm: method === "gtm" })} />
          <GoogleCredentialField label="Measurement ID" value={draft.measurementId} help="Find the G-… ID in your Google Analytics web stream." change={(measurementId) => setDraft({ ...draft, measurementId: measurementId.toUpperCase() })} />
          {draft.useGtm && <GoogleCredentialField label="Google Tag Manager Container ID" value={draft.gtmId} help="Enter the published GTM-… container that loads your Google tag." change={(gtmId) => setDraft({ ...draft, gtmId: gtmId.toUpperCase() })} />}
          <details className="cf-google-setup-options">
            <summary className="cf-cell-title">Tracking and consent</summary>
            <div className="cf-form-stack">
              <Choice label="Consent Mode" value={draft.consent} options={{ required: "Require analytics consent", consent_mode: "Google Consent Mode (basic)" }} change={(consent) => setDraft({ ...draft, consent: consent === "consent_mode" ? "consent_mode" : "required" })} />
              {([["sendPageViews", "Track Page Views"], ["navigation", "Track Single-Page Navigation"], ["outbound", "Track Outbound Link Clicks"], ["downloads", "Track File Downloads"], ["authEvents", "Track Login and Signup Events"], ["debug", "Debug Mode"]] as const).map(([key, label]) => <Toggle key={key} label={label} checked={draft[key]} change={(value) => setDraft({ ...draft, [key]: value })} />)}
            </div>
          </details>
        </>}
        {draft.service === "ad_manager" && <>
          <MethodPicker label="Google Publisher Tag deployment" value={draft.deployment ?? "direct"} items={{ direct: "Direct GPT", gtm: "Deploy GPT through GTM" }} change={(deployment) => setDraft({ ...draft, deployment })} />
          {draft.deployment === "gtm" && <GoogleCredentialField label="GTM Container ID" value={draft.gtmId ?? ""} help="Publish one GPT tag on contentflow_ad_manager_ready, after advertising consent." change={(gtmId) => setDraft({ ...draft, gtmId: gtmId.toUpperCase() })} />}
          <GoogleCredentialField label="Network Code" value={draft.networkCode} change={(networkCode) => setDraft({ ...draft, networkCode })}
            help="Add at least one placement below before enabling ad delivery." />
          <Toggle label="Enable Google Publisher Tag" checked={draft.gpt} change={(gpt) => setDraft({ ...draft, gpt })} />
          <details className="cf-google-setup-options">
          <summary className="cf-cell-title">Ad placements and delivery</summary>
          <div className="cf-form-stack">
          {([["singleRequest", "Enable Single Request Architecture"], ["lazy", "Enable Lazy Loading"], ["test", "Enable Development Test Configuration"], ["console", "Enable Publisher Console in Development"]] as const).map(([key, label]) => <Toggle key={key} label={label} checked={draft[key]} change={(value) => setDraft({ ...draft, [key]: value })} />)}
          <small>Development test configuration uses Google&apos;s sample display units. Production serving requires eligible inventory in your network.</small>
          <SizeField label="Default Ad Sizes" initial={draft.defaultSizes} change={(defaultSizes) => setDraft({ ...draft, defaultSizes })} />
          <AdUnits config={draft} replace={setDraft} />
          <div className="cf-field"><span>Authorized seller records (ads.txt)</span><AdminMonacoEditor label="Authorized seller records (ads.txt)" language="adstxt" rows={4} value={draft.existingAdsTxt ?? ""} onChange={(text) => setDraft({ ...draft, existingAdsTxt: text })} /><small>Add the seller lines provided by Google Ad Manager. These are merged with the AdSense entries at /ads.txt and don’t load or display ads.</small></div>
          </div></details>
        </>}
        <div className="cf-actions"><button type="submit" className="cf-button cf-button-primary" disabled={draft.service === "search_console" && draft.method === "file" && Boolean(fileError)}><AdminOutlineIcon name="check" size={17} /> {busy ? "Working…" : "Save Settings"}</button>
          {(saved || item.connection?.status === "connected") && <button type="button" className="cf-button" onClick={resetEditor}>Cancel</button>}
          {updated && item.settings && <button type="button" className="cf-button" onClick={() => void applySavedOAuth()}>Use Saved OAuth Configuration</button>}
        </div>
      </fieldset>
    </form>}
    </div>
    {children}
  </section>;
}
