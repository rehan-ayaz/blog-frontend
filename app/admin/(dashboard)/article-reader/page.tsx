"use client";

import { useEffect, useState, type FormEvent } from "react";
import { defaultReaderSettings, readerSettingsSchema, readerSpeeds, type ArticleReaderSettings } from "@/backend/src/article-reader";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, AdminStatus, type AdminMessage } from "@/components/admin/AdminPage";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";
import styles from "./reader-settings.module.css";

const endpoint = "/api/admin/article-reader";
type ReaderResource = { settings: ArticleReaderSettings; revision: string | null; updatedAt: string | null };

const switches = [
  ["enabled", "Enable Article Reader", "Show the player on published articles."],
  ["showSpeed", "Show speed control", "Let visitors change the reading speed."],
  ["showVoice", "Show voice selector", "Let visitors choose from voices installed on their device."],
  ["stopOnArticleChange", "Stop playback on article change", "Stop the previous article when opening another article."]
] as const;

function ReaderSettingsForm({ initial }: { initial: ReaderResource }) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial.settings);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<AdminMessage>();
  const dirty = (Object.keys(draft) as (keyof ArticleReaderSettings)[]).some((key) => draft[key] !== saved.settings[key]);

  useEffect(() => {
    if (!dirty) return;
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    function beforeLink(event: MouseEvent) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.target === "_blank" || link.hasAttribute("download")) return;
      const next = new URL(link.href);
      if (next.pathname === window.location.pathname && next.origin === window.location.origin && next.search === window.location.search) return;
      if (window.confirm("Leave without saving the Article Reader settings?")) return;
      event.preventDefault();
      event.stopPropagation();
    }
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", beforeLink, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", beforeLink, true);
    };
  }, [dirty]);

  function update<K extends keyof ArticleReaderSettings>(key: K, value: ArticleReaderSettings[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const parsed = readerSettingsSchema.safeParse(draft);
    if (!parsed.success) {
      setFeedback({ text: "Choose valid Article Reader settings.", error: true });
      return;
    }
    setSaving(true);
    setFeedback(undefined);
    try {
      const result = await adminFetch<ReaderResource>(endpoint, {
        method: "PUT",
        body: JSON.stringify({ settings: parsed.data, revision: saved.revision })
      });
      setSaved(result);
      setDraft(result.settings);
      setFeedback({ text: "Article Reader settings saved." });
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : "Could not save Article Reader settings.", error: true });
    } finally {
      setSaving(false);
    }
  }

  return <form className={"cf-panel-body " + styles.form} onSubmit={save}>
    <div className={styles.statusBar}>
      <div className={styles.statusDetails}>
        <AdminStatus value={saved.settings.enabled ? "enabled" : "disabled"} />
        {saved.updatedAt && <span>Last saved <time dateTime={saved.updatedAt}>{new Date(saved.updatedAt).toLocaleString()}</time></span>}
      </div>
      <span className={styles.pending} role="status">{dirty ? "Unsaved changes" : ""}</span>
    </div>
    <fieldset className={styles.group} disabled={saving}>
      <legend>Playback controls</legend>
      <p className={styles.groupHint}>Choose what visitors can use while listening.</p>
      <div className={styles.switchGrid}>
        {switches.map(([key, label, description]) => <label className={styles.toggle} key={key}>
          <span className={styles.toggleCopy}>
            <span className={styles.toggleTitle}>{label}</span>
            <span className={styles.toggleHint} id={"reader-" + key + "-help"}>{description}</span>
          </span>
          <input type="checkbox" role="switch" className={styles.toggleInput} checked={draft[key]}
            aria-label={label} aria-describedby={"reader-" + key + "-help"}
            onChange={(event) => update(key, event.currentTarget.checked)} />
          <span className={styles.track} aria-hidden="true" />
        </label>)}
      </div>
    </fieldset>
    <fieldset className={styles.group} disabled={saving}>
      <legend>Player defaults</legend>
      <p className={styles.groupHint}>Set where the player appears and how it starts.</p>
      <div className={styles.defaultsGrid}>
        <label className="cf-field">
          <span>Default Player Position</span>
          <select className="cf-input" value={draft.position}
            onChange={(event) => update("position", event.currentTarget.value as ArticleReaderSettings["position"])}>
            <option value="below_title">Below title and author</option>
            <option value="before_content">Before the article body</option>
            <option value="after_introduction">After the introduction</option>
          </select>
        </label>
        <label className="cf-field">
          <span>Default Reading Speed</span>
          <select className="cf-input" value={draft.speed}
            onChange={(event) => update("speed", Number(event.currentTarget.value) as ArticleReaderSettings["speed"])}>
            {readerSpeeds.map((speed) => <option key={speed} value={speed}>{speed}×</option>)}
          </select>
        </label>
        <label className="cf-field">
          <span>Default Voice Preference</span>
          <select className="cf-input" value={draft.voice}
            onChange={(event) => update("voice", event.currentTarget.value as ArticleReaderSettings["voice"])}>
            <option value="system">System default voice</option>
            <option value="article_language">Match the article language</option>
          </select>
        </label>
      </div>
    </fieldset>
    {feedback && <AdminFeedback message={feedback} />}
    <div className={styles.actions}>
      <button type="button" className="cf-button" disabled={saving} onClick={() => {
        setDraft(defaultReaderSettings);
        setFeedback({ text: "Default values loaded. Save Changes to apply them." });
      }}>Reset to Defaults</button>
      <button type="submit" className="cf-button cf-button-primary" disabled={!dirty || saving}>{saving ? "Saving..." : "Save Changes"}</button>
    </div>
  </form>;
}

export default function ArticleReaderSettingsPage() {
  const resource = useAdminResource<ReaderResource>(endpoint);
  return <div className={"cf-workspace " + styles.workspace}>
    <AdminPageHeader title="Article Reader" description="Manage the listen option on published blog articles." />
    <section className="cf-panel" aria-label="Article Reader settings" aria-busy={resource.loading}>
      <AdminPanelHeader title="Reader Settings" icon="article-reader" />
      <AdminResult {...resource} empty="No reader settings available" icon="article-reader">
        {resource.data && <ReaderSettingsForm initial={resource.data} />}
      </AdminResult>
    </section>
  </div>;
}
