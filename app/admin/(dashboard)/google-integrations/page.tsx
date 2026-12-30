"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { AdSenseSettings } from "@/components/admin/AdSenseSettings";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { RecaptchaPanel } from "@/components/admin/RecaptchaPanel";
import { GoogleWebsiteSettings } from "@/components/admin/GoogleWebsiteSettings";
import { GoogleCredentialField } from "@/components/admin/GoogleCredentialField";
import { GoogleConnectionStatus, GoogleConnectionSetup } from "@/components/admin/GoogleConnectionPanel";
import { AdminFeedback, AdminPageHeader, AdminResult, AdminStatus, type AdminMessage } from "@/components/admin/AdminPage";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { googleService, googleSettings, type GoogleIntegrationSummary, type GooglePlacement, type GoogleResource, type GoogleService, type GoogleSettings, type PlacementPosition } from "@/backend/src/google/contracts";
import { adminFetch } from "@/lib/admin-api";

const api = "/api/admin/google";
const labels: Record<GoogleService, string> = { search_console: "Search Console", ga4: "Google Analytics 4", adsense: "AdSense", ad_manager: "Ad Manager" };
const positions: Record<PlacementPosition, string> = { sidebar: "Sidebar", article_end: "Article End", footer: "Footer" };
const callbackMessages: Record<string, AdminMessage> = {
  connected: { text: "Google account connected. Select a resource and save your settings." },
  denied: { text: "Google authorization was cancelled.", error: true },
  expired: { text: "The authorization attempt expired. Start a new connection.", error: true },
  consent_required: { text: "Google did not grant offline access and the required permission. Connect again and grant access.", error: true },
  failed: { text: "Google could not complete the connection. Check the OAuth setup and try again.", error: true }
};

function emptySettings(service: GoogleService): GoogleSettings {
  if (service === "search_console") return { service, enabled: false, propertyUrl: "", verificationToken: "" };
  if (service === "ga4") return { service, enabled: false, propertyId: "", streamId: "", measurementId: "", sendPageViews: true };
  if (service === "adsense") return { service, enabled: false, accountId: "", publisherId: "", websiteDomain: "", autoAds: false, placements: [] };
  return { service, enabled: false, networkCode: "", placements: [] };
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return <div className="cf-field"><label htmlFor={id}>{label}</label>{children}</div>;
}

function ResourceSelect({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: GoogleResource[]; onChange: (value: string) => void }) {
  return <Field id={id} label={label}>
    <select id={id} className="cf-input" value={value} onChange={(event) => onChange(event.target.value)} required>
      <option value="">Select {label.toLowerCase()}</option>
      {value && !options.some((option) => option.id === value) && <option value={value}>{value}</option>}
      {options.map((option) => <option key={option.id} value={option.id}>
        {option.label || option.id}{option.permission ? ` · ${option.permission}` : option.state ? ` · ${option.state}` : ""}
      </option>)}
    </select>
  </Field>;
}

function Placements({ placements, units, onChange }: { placements: GooglePlacement[]; units: GoogleResource[]; onChange: (placements: GooglePlacement[]) => void }) {
  const update = (index: number, patch: Partial<GooglePlacement>) => onChange(placements.map((placement, i) => i === index ? { ...placement, ...patch } : placement));
  const unused = (Object.keys(positions) as PlacementPosition[]).find((position) => !placements.some((placement) => placement.position === position));
  return <div className="cf-form-stack">
    {placements.map((placement, index) => {
      const id = `google-placement-${index}`;
      const sizes = units.find((unit) => unit.id === placement.unitId)?.sizes ?? [];
      return <div key={index} className="cf-faq-entry">
        <div className="cf-field-grid">
          <Field id={`${id}-position`} label="Website Placement">
            <select id={`${id}-position`} className="cf-input" value={placement.position} onChange={(event) => update(index, { position: event.target.value as PlacementPosition })}>
              {Object.entries(positions).map(([value, label]) => <option key={value} value={value} disabled={placements.some((other, i) => i !== index && other.position === value)}>{label}</option>)}
            </select>
          </Field>
          <ResourceSelect id={`${id}-unit`} label="Ad Unit" value={placement.unitId} options={units} onChange={(unitId) => {
            const size = units.find((unit) => unit.id === unitId)?.sizes?.[0];
            update(index, { unitId, ...size });
          }} />
          {sizes.length > 0 ? <Field id={`${id}-size`} label="Ad Size">
            <select id={`${id}-size`} className="cf-input" value={`${placement.width}x${placement.height}`} onChange={(event) => {
              const size = sizes.find(({ width, height }) => `${width}x${height}` === event.target.value);
              if (size) update(index, size);
            }}>
              {sizes.map(({ width, height }) => <option key={`${width}x${height}`} value={`${width}x${height}`}>{width} × {height}</option>)}
            </select>
          </Field> : <>
            <Field id={`${id}-width`} label="Width (px)"><input id={`${id}-width`} type="number" min={1} max={1600} className="cf-input" required value={placement.width || ""} onChange={(event) => update(index, { width: Number(event.target.value) })} /></Field>
            <Field id={`${id}-height`} label="Height (px)"><input id={`${id}-height`} type="number" min={1} max={1000} className="cf-input" required value={placement.height || ""} onChange={(event) => update(index, { height: Number(event.target.value) })} /></Field>
          </>}
        </div>
        <div><button type="button" className="cf-button cf-button-small cf-button-danger" onClick={() => onChange(placements.filter((_, i) => i !== index))}><AdminOutlineIcon name="trash" size={15} /> Remove Placement</button></div>
      </div>;
    })}
    <div><button type="button" className="cf-button cf-button-small" disabled={!unused} onClick={() => unused && onChange([...placements, { position: unused, unitId: "", width: 300, height: 250 }])}>
      <AdminOutlineIcon name="plus" size={16} /> Add Placement
    </button></div>
  </div>;
}

function ServicePanel({ item, refresh, setMessage }: { item: GoogleIntegrationSummary; refresh: () => void; setMessage: (message?: AdminMessage) => void }) {
  const service = item.service;
  const isReporting = service === "search_console" || service === "ga4";
  const [draft, setDraft] = useState(item.settings ?? emptySettings(service));
  const [directory, setDirectory] = useState<GoogleResource[]>([]);
  const [children, setChildren] = useState<GoogleResource[]>([]);
  const [working, setWorking] = useState<string>();
  const [editingResource, setEditingResource] = useState(false);
  const connected = item.connection?.status === "connected";
  const editable = connected && item.available;
  const apiPath = `${api}/${service}`;

  async function run(name: string, action: () => Promise<void>) {
    setWorking(name);
    setMessage(undefined);
    try { await action(); }
    catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "The Google integration request failed.", error: true });
      if (error instanceof Error && "code" in error && ["invalid_grant", "not_connected"].includes(String(error.code))) refresh();
    } finally { setWorking(undefined); }
  }

  const connect = () => run("connect", async () => {
    const { continueTo } = await adminFetch<{ continueTo: string }>(`${apiPath}/connect`, { method: "POST", body: "{}" });
    if (continueTo !== `${api}/oauth/authorize`) throw new Error("Unable to start Google authorization.");
    window.location.assign(new URL(continueTo, window.location.origin).toString());
  });

  function discover(parent?: string) {
    return run("discover", async () => {
      const { items } = await adminFetch<{ items: GoogleResource[] }>(`${apiPath}/resources`, { method: "POST", body: JSON.stringify({ parent }) });
      if (parent) setChildren(items);
      else setDirectory(items);
      setMessage({ text: items.length ? `Loaded ${items.length} Google ${items.length === 1 ? "resource" : "resources"}.` : "Google returned no resources for this account." });
    });
  }

  function command(name: "disconnect" | "sync" | "disable", text: string) {
    return run(name, async () => {
      await adminFetch(`${apiPath}/${name}`, { method: "POST", body: "{}" });
      setMessage({ text });
      refresh();
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    await run("save", async () => {
      const parsed = googleSettings.safeParse(isReporting ? { ...draft, enabled: true } : draft);
      if (!parsed.success) throw new Error(`Check these fields: ${[...new Set(parsed.error.issues.map(({ path }) => path.join(".")))].filter(Boolean).join(", ")}.`);
      await adminFetch(`${apiPath}/settings`, { method: "PUT", body: JSON.stringify(parsed.data) });
      setMessage({ text: "Integration settings saved and verified." });
      refresh();
    });
  }

  const canShowOAuth = item.available || (item.connection && item.connection.status !== "disconnected");
  if (isReporting && connected && item.settings?.service === service && item.lastVerifiedAt) {
    const selection = item.settings;
    return <GoogleConnectionStatus name={labels[service]} enabled={item.enabled} busy={Boolean(working)} available={item.available}
      onToggle={(enabled) => {
        if (!enabled) { void command("disable", "Integration paused. The Google account remains connected."); return; }
        void run("enable", async () => {
          await adminFetch(apiPath + "/settings", { method: "PUT", body: JSON.stringify({ ...selection, enabled: true }) });
          setMessage({ text: "Integration enabled." });
          refresh();
        });
      }}
      onDisconnect={() => {
        if (window.confirm("Disconnect this Google account from the integration?")) {
          void command("disconnect", "Google account disconnected.");
        }
      }}
    />;
  }
  return <>
    {isReporting && !item.available && <GoogleConnectionSetup service={service} onRefresh={refresh} />}
    <GoogleWebsiteSettings item={item} reload={refresh}>
    {canShowOAuth && <details className="cf-panel-body cf-google-oauth-details" open={isReporting || (editable && !item.settings) ? true : undefined}>
      <summary className="cf-cell-title">{connected ? "Manage Google Account" : "Connect Google Account"}</summary>
      <div className="cf-form-stack">
        <div className="cf-actions">
          <AdminStatus value={item.connection?.status ?? "disconnected"} />
          {connected && item.connection?.email && <span className="cf-list-count">{item.connection.email}</span>}
        </div>
        <div className="cf-actions">
          {item.available && <button type="button" className="cf-button cf-button-primary" disabled={Boolean(working)} onClick={connect}>{connected ? "Reconnect" : isReporting ? "Connect Google Account" : "Connect"}</button>}
          {editable && item.settings && <button type="button" className="cf-button" disabled={Boolean(working)} onClick={() => command("sync", "Google connection verified and synchronized.")}>Verify &amp; Sync</button>}
          {connected && item.enabled && <button type="button" className="cf-button" disabled={Boolean(working)} onClick={() => command("disable", "Integration disabled.")}>Disable Integration</button>}
          {item.connection && item.connection.status !== "disconnected" && <button type="button" className="cf-button cf-button-danger" disabled={Boolean(working)} onClick={() => { if (window.confirm("Disconnect this Google account from the integration?")) void command("disconnect", "Google account disconnected."); }}>Disconnect</button>}
        </div>
      {!isReporting && editable && item.settings && !editingResource && <>
        {item.settings.service === "search_console" && <>
          <p className="cf-list-count">{item.settings.propertyUrl}</p>
          {item.settings.verificationToken && <GoogleCredentialField label="HTML Verification Token" value={item.settings.verificationToken} />}
        </>}
        {item.settings.service === "ga4" && <GoogleCredentialField label="Measurement ID" value={item.settings.measurementId} />}
        {item.settings.service === "ad_manager" && <GoogleCredentialField label="Network Code" value={item.settings.networkCode} />}
        <div><button type="button" className="cf-button" onClick={() => setEditingResource(true)}>Edit Google Resource</button></div>
      </>}
      {editable && (isReporting || !item.settings || editingResource) && <form onSubmit={save}>
        <fieldset className="cf-form-stack" disabled={!editable || Boolean(working)}>
          <div><button type="button" className="cf-button" onClick={() => discover()}><AdminOutlineIcon name="refresh" size={16} /> Load Google Resources</button></div>
          {draft.service === "search_console" && <>
            <ResourceSelect id="gsc-property" label="Search Console Property" value={draft.propertyUrl} options={directory} onChange={(propertyUrl) => setDraft({ ...draft, propertyUrl })} />
            <GoogleCredentialField id="gsc-verification" label="HTML Verification Token (optional)"
              value={draft.verificationToken} change={(value) => setDraft({ ...draft, verificationToken: value.trim() })} />
          </>}
          {draft.service === "ga4" && <>
            <ResourceSelect id="ga-property" label="GA4 Property" value={draft.propertyId} options={directory} onChange={(propertyId) => { setChildren([]); setDraft({ ...draft, propertyId, streamId: "", measurementId: "" }); }} />
            <div><button className="cf-button" type="button" disabled={!draft.propertyId} onClick={() => discover(draft.propertyId)}>Load Web Streams</button></div>
            <ResourceSelect id="ga-stream" label="Web Data Stream" value={draft.streamId} options={children} onChange={(streamId) => setDraft({ ...draft, streamId, measurementId: children.find((stream) => stream.id === streamId)?.measurementId ?? "" })} />
            <GoogleCredentialField id="ga-measurement" label="Measurement ID" value={draft.measurementId} required
              change={(value) => setDraft({ ...draft, measurementId: value.trim().toUpperCase() })} />
            <label className="cf-check"><input type="checkbox" className="cf-check-input" checked={draft.sendPageViews} onChange={(event) => setDraft({ ...draft, sendPageViews: event.target.checked })} /> Send page views</label>
          </>}
          {draft.service === "ad_manager" && <>
            <ResourceSelect id="gam-network" label="Network Code" value={draft.networkCode} options={directory} onChange={(networkCode) => { setChildren([]); setDraft({ ...draft, networkCode, placements: [] }); }} />
            <div><button className="cf-button" type="button" disabled={!draft.networkCode} onClick={() => discover(draft.networkCode)}>Load Ad Units</button></div>
          </>}
          {draft.service === "ad_manager" && <Placements placements={draft.placements} units={children} onChange={(placements) => setDraft({ ...draft, placements })} />}
          {!isReporting && <label className="cf-check"><input type="checkbox" className="cf-check-input" checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} /> Enable integration</label>}
          <div className="cf-actions">
            <button type="submit" className="cf-button cf-button-primary"><AdminOutlineIcon name="check" size={17} /> {working === "save" ? "Saving…" : "Save Settings"}</button>
            {!isReporting && item.settings && <button type="button" className="cf-button" onClick={() => { setDraft(item.settings ?? emptySettings(service)); setEditingResource(false); }}>Cancel</button>}
          </div>
        </fieldset>
      </form>}
      </div>
    </details>}
    </GoogleWebsiteSettings>
  </>;
}

function OAuthIntegrations({ active, callback }: { active: GoogleService; callback: string | null }) {
  const [notice, setNotice] = useState<{ service: GoogleService; message?: AdminMessage }>();
  const resource = useAdminResource<{ items: GoogleIntegrationSummary[] }>(`${api}/integrations`);
  const item = resource.data?.items.find((entry) => entry.service === active);
  const feedback = notice?.service === active ? notice.message : callback && Object.hasOwn(callbackMessages, callback) ? callbackMessages[callback] : undefined;
  return <>
    {feedback && <AdminFeedback message={feedback} />}
    {item ? (item.service === "adsense" ? <AdSenseSettings item={item} /> :
      <ServicePanel key={item.service} item={item} refresh={resource.reload} setMessage={(message) => setNotice({ service: active, message })} />) : <section className="cf-panel" aria-label="Google integration status">
      <AdminResult {...resource} empty="No integrations available" icon="integrations">{null}</AdminResult>
    </section>}
  </>;
}

export default function GoogleIntegrationsPage() {
  const params = useSearchParams();
  const selected = params.get("service");
  const choice = googleService.safeParse(selected);
  const active = selected === "recaptcha" ? selected : choice.success ? choice.data : "search_console";
  return <div className="cf-workspace cf-google-workspace">
    <AdminPageHeader title={active === "recaptcha" ? "reCAPTCHA" : labels[active]} />
    {active === "recaptcha" ? <RecaptchaPanel /> : <OAuthIntegrations active={active} callback={params.get("google")} />}
  </div>;
}
