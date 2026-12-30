"use client";

import { AdminMonacoEditor } from "@/components/admin/AdminMonacoEditor";

import { useState, type FormEvent } from "react";
import { websiteSettings, type WebsiteSettings } from "@/backend/src/google/website-contracts";
import type { GoogleIntegrationSummary } from "@/backend/src/google/contracts";
import { homepageAdPositions, homepageAdSlots } from "@/backend/src/google/homepage-ad-slots";
import { adminFetch } from "@/lib/admin-api";
import { AdminFeedback, AdminPanelHeader, AdminStatus, type AdminMessage } from "./AdminPage";
import { GoogleCredentialField } from "./GoogleCredentialField";

type Settings = Extract<WebsiteSettings, { service: "adsense" }>;
type Placement = Settings["placements"][number];
const publisherPattern = /^ca-pub-[0-9]{16}$/;
const normalizePublisher = (value: string) => value.trim().toLowerCase().replace(/^pub-/, "ca-pub-");
const slotOrder = new Map<string, number>(homepageAdPositions.map((position, index) => [position, index]));

function readSettings(item: GoogleIntegrationSummary): Settings {
  if (item.websiteSettings?.service === "adsense") return item.websiteSettings;
  const previous = item.settings?.service === "adsense" ? item.settings : undefined;
  return {
    mode: "website", service: "adsense", enabled: Boolean(previous?.enabled && item.enabled),
    publisherId: previous?.publisherId ?? "", autoAds: previous?.autoAds ?? false,
    manageAdsTxt: false, existingAdsTxt: "", verificationMeta: false,
    placements: previous?.placements.map(({ position, unitId: slot, width, height }) => ({
      id: `existing-${position}`, name: `${position.replace("_", " ")} ad`, enabled: true, position,
      slot, width, height, pages: [], device: "both", paragraph: 2
    })) ?? []
  };
}

function withHomepageSlots(saved: Settings) {
    const placements = [...saved.placements];
    for (const position of homepageAdPositions) {
      if (placements.some((ad) => ad.position === position)) continue;
      const { name, width, height, fluid } = homepageAdSlots[position];
      placements.push({ id: position, position, name, width, height, slot: "", enabled: false,
        pages: ["/"], device: fluid ? "both" : "desktop", paragraph: 2 });
    }
    return { ...saved, placements: placements.sort((a, b) =>
      (slotOrder.get(a.position) ?? homepageAdPositions.length) - (slotOrder.get(b.position) ?? homepageAdPositions.length)) };
}

export function AdSenseSettings({ item }: { item: GoogleIntegrationSummary }) {
  const [saved, setSaved] = useState(() => readSettings(item));
  const [draft, setDraft] = useState(() => withHomepageSlots(saved));
  const [editing, setEditing] = useState(!publisherPattern.test(saved.publisherId));
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<AdminMessage>();

  function updatePlacement(id: string, change: Partial<Pick<Placement, "slot" | "enabled">>) {
    setDraft((current) => ({ ...current, placements: current.placements.map((ad) => ad.id === id ? { ...ad, ...change } : ad) }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const placements = draft.placements.map((ad) => ({ ...ad, slot: ad.slot.trim() }));
    const invalid = placements.find((ad) => (ad.enabled || ad.slot) && !/^[1-9][0-9]{0,19}$/.test(ad.slot));
    if (invalid) {
      setFeedback({ text: `Enter a valid numeric Ad Slot ID for ${invalid.name}.`, error: true });
      return;
    }
    const publisherId = normalizePublisher(draft.publisherId);
    if ((publisherId || draft.enabled || draft.manageAdsTxt || draft.verificationMeta) && !publisherPattern.test(publisherId)) {
      setFeedback({ text: "Use the Publisher ID from AdSense, in ca-pub- followed by 16 digits format.", error: true });
      return;
    }
    const configured = placements.filter((ad) => ad.slot);
    if (configured.length > 30) {
      setFeedback({ text: "AdSense supports up to 30 saved ad units. Clear an unused Slot ID to add another.", error: true });
      return;
    }
    const parsed = websiteSettings.safeParse({ ...draft, publisherId, placements: configured });
    if (!parsed.success || parsed.data.service !== "adsense") {
      setFeedback({ text: !parsed.success ? parsed.error.issues[0]?.message || "Check your AdSense settings." : "Check your AdSense settings.", error: true });
      return;
    }
    setBusy(true);
    setFeedback(undefined);
    try {
      await adminFetch("/api/admin/google/adsense/settings", { method: "PUT", body: JSON.stringify(parsed.data) });
      setSaved(parsed.data);
      setDraft({ ...parsed.data, placements });
      setEditing(!publisherPattern.test(parsed.data.publisherId));
      setFeedback({ text: "AdSense settings saved." });
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : "Unable to save AdSense settings.", error: true });
    } finally { setBusy(false); }
  }

  const publisherId = normalizePublisher(draft.publisherId);
  const validPublisher = publisherPattern.test(publisherId);
  const adScript = validPublisher ? '<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client='+publisherId+'" crossorigin="anonymous"></script>' : "";
  async function copyAdScript() {
    try { await navigator.clipboard.writeText(adScript); setFeedback({ text: "AdSense script copied." }); }
    catch { setFeedback({ text: "Copy the script manually from its preview.", error: true }); }
  }
  const hasAdsTxt = Boolean(saved.existingAdsTxt.trim() || (saved.manageAdsTxt && saved.publisherId));
  return <section className="cf-panel" aria-label="AdSense settings">
    <AdminPanelHeader title="Website Setup" icon="integrations" action={!editing && <button type="button" className="cf-button cf-button-small" onClick={() => setEditing(true)}>Edit Setup</button>} />
    <div className="cf-panel-body cf-form-stack">
      <AdminStatus value={saved.enabled ? "enabled" : "disabled"} label={saved.enabled ? "Ads enabled" : "Ads off"} />
      {feedback && <AdminFeedback message={feedback} />}
      {!editing ? <>
        <GoogleCredentialField label="Publisher ID" value={saved.publisherId} />
        <div className="cf-actions">
          <a className="cf-button" href="https://adsense.google.com/adsense/" target="_blank" rel="noopener noreferrer">Open AdSense</a>
          {hasAdsTxt && <a className="cf-button" href="/ads.txt" target="_blank" rel="noopener noreferrer">View ads.txt</a>}
        </div>
      </> : <form className="cf-form-stack" onSubmit={save}>
      <fieldset className="cf-form-stack" disabled={busy}>
        <GoogleCredentialField label="Publisher ID" value={draft.publisherId} placeholder="ca-pub- followed by 16 digits"
          maxLength={48} aria-invalid={Boolean(draft.publisherId.trim() && !validPublisher) || undefined}
          change={(publisherId) => setDraft({ ...draft, publisherId })} />
        <div className="cf-actions">
          <a className="cf-button cf-button-small" href="https://adsense.google.com/adsense/" target="_blank" rel="noopener noreferrer">Open Google AdSense</a>
          <a className="cf-button cf-button-small" href="https://support.google.com/adsense/answer/12169212" target="_blank" rel="noopener noreferrer">Google setup guide</a>
          {process.env.NODE_ENV === "development" && <a className="cf-button cf-button-small" href="/?ad-preview=1" target="_blank" rel="noopener noreferrer">Preview homepage slots</a>}
        </div>
        <label className="cf-check">
          <input type="checkbox" className="cf-check-input" checked={draft.manageAdsTxt} onChange={(event) => setDraft({ ...draft, manageAdsTxt: event.target.checked })} /> Include Google seller entry in ads.txt
        </label>
        <label className="cf-check">
          <input type="checkbox" className="cf-check-input" checked={draft.verificationMeta ?? false} onChange={(event) => setDraft({ ...draft, verificationMeta: event.target.checked })} /> Publish the verification tag
        </label>
        <details className="cf-google-setup-options">
        <summary className="cf-cell-title">Ad serving and placements</summary>
        <div className="cf-form-stack">
        {validPublisher && <>
          <GoogleCredentialField label="Generated AdSense Script" value={adScript} />
          <div><button type="button" className="cf-button cf-button-small" onClick={() => void copyAdScript()}>Copy snippet</button></div>
        </>}
        <div className="cf-field">
          <label htmlFor="cf-adsense-seller-code">Additional ads.txt entries</label>
          <AdminMonacoEditor id="cf-adsense-seller-code" label="Additional ads.txt entries" language="adstxt" rows={4} maxLength={32000} value={draft.existingAdsTxt}
            onChange={(text) => setDraft({ ...draft, existingAdsTxt: text })} />
          <small>Plain-text seller entries from your providers. Existing entries are kept when you add or remove the generated Google entry.</small>
        </div>
        <h3 className="cf-cell-title">Ad serving</h3>
        <p className="cf-field-hint">Finish verification and request review in Google AdSense. Turn on ad serving only after Google marks your site Ready and you have configured the required site consent.</p>
        <label className="cf-check">
          <input type="checkbox" className="cf-check-input" checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} /> Enable ads on the website
        </label>
        <label className="cf-check">
          <input type="checkbox" className="cf-check-input" checked={draft.autoAds} onChange={(event) => setDraft({ ...draft, autoAds: event.target.checked })} /> Use Auto Ads (also configure in Google AdSense)
        </label>
        <h3 className="cf-adsense-slot-heading">Ad slots</h3>
        <div className="cf-adsense-slots">
        {draft.placements.map((ad) => <div className="cf-faq-entry" key={ad.id}>
          <label className="cf-check"><input type="checkbox" className="cf-check-input" checked={ad.enabled} onChange={(event) => updatePlacement(ad.id, { enabled: event.target.checked })} /> {ad.name}</label>
          <GoogleCredentialField label={`${ad.name} Ad Slot ID`} inputMode="numeric" value={ad.slot} change={(slot) => updatePlacement(ad.id, { slot })} />
        </div>)}
        </div>
        </div></details>
        <div className="cf-actions">
          <button type="submit" className="cf-button cf-button-primary">{busy ? "Saving…" : "Save Settings"}</button>
          {publisherPattern.test(saved.publisherId) && <button type="button" className="cf-button" onClick={() => { setDraft(withHomepageSlots(saved)); setEditing(false); }}>Cancel</button>}
        </div>
      </fieldset>
    </form>}
    </div>
  </section>;
}
