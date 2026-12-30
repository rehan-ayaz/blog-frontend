"use client";

import { useEffect, useState, type FormEvent } from "react";
import { defaultSocialLinks, socialLinksSchema, type SocialLinkItem } from "@/backend/src/site-config";
import { getSocialPlatform, type SocialPlatformId } from "@/backend/src/social-platforms";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, type AdminMessage } from "@/components/admin/AdminPage";
import { SocialPlatformPicker } from "@/components/admin/SocialPlatformPicker";
import styles from "@/components/admin/SocialPlatformPicker.module.css";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";

function isWebUrl(value: string) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export default function SocialMediaManagementPage() {
  const settings = useAdminResource<{ settings: { social_links?: SocialLinkItem[] } }>("/api/admin/settings");
  const [links, setLinks] = useState<SocialLinkItem[]>([]);
  const [platform, setPlatform] = useState<SocialPlatformId | "">("");
  const [url, setUrl] = useState("");
  const [message, setMessage] = useState<AdminMessage>();
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(false);
  const canEdit = ready && !saving && !settings.loading && !settings.error;

  useEffect(() => {
    if (!settings.data) return;
    const parsed = socialLinksSchema.safeParse(settings.data.settings.social_links ?? defaultSocialLinks);
    if (parsed.success) {
      setLinks(parsed.data);
      setReady(true);
    } else {
      setReady(false);
      setMessage({ text: "Saved links could not be read. No changes were made.", error: true });
    }
  }, [settings.data]);

  async function persist(nextLinks: SocialLinkItem[], successText: string) {
    if (!canEdit) return false;
    const parsed = socialLinksSchema.safeParse(nextLinks);
    if (!parsed.success) {
      setMessage({ text: "Check your platform links before saving.", error: true });
      return false;
    }
    setSaving(true);
    setMessage(undefined);
    try {
      await adminFetch("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({ social_links: parsed.data })
      });
      setLinks(parsed.data);
      setMessage({ text: successText });
      return true;
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not save social links.", error: true });
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function addPlatform(event: FormEvent) {
    event.preventDefault();
    const choice = getSocialPlatform(platform);
    if (!choice) {
      setMessage({ text: "Select a platform first.", error: true });
      return;
    }
    if (!isWebUrl(url.trim())) {
      setMessage({ text: "Enter a full platform URL starting with https:// or http://.", error: true });
      return;
    }
    const next = [...links, {
      id: `soc-${crypto.randomUUID()}`, platform: choice.name, icon: choice.id, url: url.trim(), enabled: true
    }];
    if (await persist(next, "Social media platform added.")) {
      setPlatform("");
      setUrl("");
    }
  }

  function update(id: string, patch: Partial<SocialLinkItem>) {
    setLinks((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  }

  function move(index: number, direction: -1 | 1) {
    setLinks((current) => {
      const next = [...current];
      const target = index + direction;
      if (!next[index] || !next[target]) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function saveChanges() {
    if (links.some((item) => !item.url.startsWith("#") && !isWebUrl(item.url.trim()))) {
      setMessage({ text: "Use a complete web URL for each updated platform link.", error: true });
      return;
    }
    void persist(links.map((item) => ({ ...item, url: item.url.trim() })), "Social media links updated across the website.");
  }

  return <div className="cf-workspace">
    <AdminPageHeader title="Social Media Management"
      description="Choose where visitors can find you and manage the order of your links."
      actions={<button type="button" className="cf-button cf-button-primary" disabled={!canEdit} onClick={saveChanges}>
        <AdminOutlineIcon name="check" size={16} /> {saving ? "Saving…" : "Save Changes"}
      </button>} />
    {message && <AdminFeedback message={message} />}
    {settings.error && <div className="cf-actions">
      <AdminFeedback message={{ text: "Saved links could not be loaded.", error: true }} />
      <button type="button" className="cf-button" onClick={settings.reload}>Retry</button>
    </div>}
    <div className={styles.layout}>
      <section className="cf-panel">
        <AdminPanelHeader title="Add Social Platform" icon="plus" />
        <form className="cf-panel-body cf-form-stack" onSubmit={addPlatform}>
          <div className="cf-field">
            <label htmlFor="soc-platform">Platform</label>
            <SocialPlatformPicker id="soc-platform" value={platform} onChange={setPlatform} disabled={!canEdit} />
          </div>
          <div className="cf-field">
            <label htmlFor="soc-url">Platform URL</label>
            <input id="soc-url" type="url" className="cf-input" value={url} maxLength={500} disabled={!canEdit}
              onChange={(event) => setUrl(event.target.value)} placeholder="https://…" required />
          </div>
          <button type="submit" className="cf-button cf-button-primary" disabled={!canEdit}>
            <AdminOutlineIcon name="plus" size={16} /> Add Social Link
          </button>
        </form>
      </section>
      <section className="cf-panel">
        <AdminPanelHeader title="Configured Social Links" icon="marketing" />
        <div className="cf-panel-body cf-form-stack">
          {settings.loading && <p role="status">Loading saved links…</p>}
          {ready && !links.length && <p>No social links configured yet.</p>}
          {links.map((item, index) => (
            <div key={item.id} className={styles.entry}>
              <div className={styles.entryFields}>
                <div className="cf-field">
                  <label htmlFor={`platform-${item.id}`}>Platform</label>
                  <SocialPlatformPicker id={`platform-${item.id}`} value={item.icon} disabled={!canEdit}
                    onChange={(id) => { const choice = getSocialPlatform(id); if (choice) update(item.id, { icon: id, platform: choice.name }); }} />
                </div>
                <div className="cf-field">
                  <label htmlFor={`url-${item.id}`}>Platform URL</label>
                  <input id={`url-${item.id}`} type="url" className="cf-input" value={item.url} maxLength={500} disabled={!canEdit}
                    onChange={(event) => update(item.id, { url: event.target.value })} />
                </div>
              </div>
              <div className={styles.controls}>
                <label className="cf-check"><input className="cf-check-input" type="checkbox" checked={item.enabled} disabled={!canEdit}
                  onChange={(event) => update(item.id, { enabled: event.target.checked })} aria-label={`Show ${item.platform}`} /> Visible</label>
                <button type="button" className="cf-button cf-button-small" aria-label={`Move ${item.platform} up`}
                  onClick={() => move(index, -1)} disabled={!canEdit || index === 0}><AdminOutlineIcon name="arrow-up" size={16} /></button>
                <button type="button" className="cf-button cf-button-small" aria-label={`Move ${item.platform} down`}
                  onClick={() => move(index, 1)} disabled={!canEdit || index === links.length - 1}><AdminOutlineIcon name="arrow-down" size={16} /></button>
                <button type="button" className="cf-button cf-button-small cf-button-danger" aria-label={`Remove ${item.platform}`}
                  onClick={() => setLinks((current) => current.filter((link) => link.id !== item.id))} disabled={!canEdit}>
                  <AdminOutlineIcon name="trash" size={16} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  </div>;
}
