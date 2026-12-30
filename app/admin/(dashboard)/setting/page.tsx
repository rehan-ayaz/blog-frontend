"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AdminSmtpProviders } from "@/components/admin/AdminSmtpProviders";
import { AdminApiManagement } from "@/components/admin/AdminApiManagement";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminImageUploadField } from "@/components/admin/AdminImageUploadField";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, type AdminMessage } from "@/components/admin/AdminPage";
import { adminFetch } from "@/lib/admin-api";
import styles from "./settings.module.css";

export default function AdminSettingsPage() {
  const tab = useSearchParams().get("tab");
  const smtp = tab === "smtp";
  const apiManagement = tab === "api-management";
  const legacyCloudinary = tab === "media" || tab === "cloudinary";
  const router = useRouter();
  useEffect(() => { if (legacyCloudinary) router.replace("/admin/media?tab=cloudinary"); }, [legacyCloudinary, router]);
  const [siteTitle, setSiteTitle] = useState("");
  const [siteDescription, setSiteDescription] = useState("");
  const [faviconUrl, setFaviconUrl] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [darkLogoUrl, setDarkLogoUrl] = useState("");
  const [darkFaviconUrl, setDarkFaviconUrl] = useState("");
  const [seoIndex, setSeoIndex] = useState(true);
  const [defaultTheme, setDefaultTheme] = useState<"light" | "dark" | "system">("light");
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [action, setAction] = useState<"save" | "cache">();
  const [feedback, setFeedback] = useState<AdminMessage>();

  async function loadSettings() {
    setLoadError("");
    try {
      const { settings } = await adminFetch<{ settings: Record<string, unknown> }>("/api/admin/settings");
      setSiteTitle(String(settings.site_title ?? ""));
      setSiteDescription(String(settings.site_description ?? ""));
      setFaviconUrl(String(settings.favicon_url ?? "/images/favicon.png"));
      setLogoUrl(String(settings.logo_url ?? "/images/logo.svg"));
      setDarkLogoUrl(String(settings.dark_logo_url ?? ""));
      setDarkFaviconUrl(String(settings.dark_favicon_url ?? ""));
      setSeoIndex(settings.seo_robots_index !== false);
      setDefaultTheme(settings.default_theme === "dark" || settings.default_theme === "system" ? settings.default_theme : "light");
      setLoaded(true);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Failed to load settings.");
    }
  }

  useEffect(() => {
    void loadSettings();
  }, []);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    setAction("save");
    setFeedback(undefined);
    try {
      await adminFetch("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({
          site_title: siteTitle,
          site_description: siteDescription,
          favicon_url: faviconUrl.trim(),
          logo_url: logoUrl.trim(),
          dark_logo_url: darkLogoUrl.trim(),
          dark_favicon_url: darkFaviconUrl.trim(),
          seo_robots_index: seoIndex,
          default_theme: defaultTheme
        })
      });
      setFeedback({ text: "Settings saved." });
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : "Failed to save settings.", error: true });
    } finally {
      setAction(undefined);
    }
  }

  async function onGlobalCacheClear() {
    setAction("cache");
    setFeedback(undefined);
    try {
      const { cacheVersion } = await adminFetch<{ cacheVersion: number }>("/api/admin/cache/clear", {
        method: "POST",
        body: JSON.stringify({ scope: "global" })
      });
      setFeedback({ text: 'Site cache cleared (v' + cacheVersion + ').' });
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : "Failed to clear the site cache.", error: true });
    } finally {
      setAction(undefined);
    }
  }

  return (
    <div className={"cf-workspace " + styles.workspace}>
      <AdminPageHeader title="Settings" description="Manage site details, search settings and cache." />
      <nav className="cf-filter-tabs" aria-label="Settings sections">
        <Link className="cf-button cf-button-small" href="/admin/setting" aria-current={!smtp && !apiManagement && !legacyCloudinary ? "page" : undefined}>General</Link>
        <Link className="cf-button cf-button-small" href="/admin/setting?tab=smtp" aria-current={smtp ? "page" : undefined}>SMTP</Link>
        <Link className="cf-button cf-button-small" href="/admin/setting?tab=api-management" aria-current={apiManagement ? "page" : undefined}>API Management</Link>
      </nav>
      {legacyCloudinary ? <div className={styles.layout}><p className="cf-muted">Opening Cloudinary in Media Library…</p></div> : apiManagement ? <div className={styles.layout}><AdminApiManagement /></div> : smtp ? <div className={styles.layout}><AdminSmtpProviders /></div> : <>
      {feedback && <AdminFeedback message={feedback} />}

      <div className={styles.layout}>
        <section className="cf-panel" id="site-configuration" aria-label="Site Configuration" aria-busy={!loaded && !loadError}>
          <AdminPanelHeader title="Site Configuration" icon="gear" />
          {!loaded ? (
            <AdminResult loading={!loadError} error={loadError} reload={loadSettings} empty="No settings available" icon="gear">{null}</AdminResult>
          ) : (
            <form onSubmit={onSave}>
              <fieldset className={'cf-panel-body cf-form-stack ' + styles.form} disabled={Boolean(action)}>
                <section className={styles.section} aria-labelledby="settings-site-details">
                  <div className={styles.sectionHeading}>
                    <h3 id="settings-site-details">Site details</h3>
                    <p>Set the name and description of your website.</p>
                  </div>
                  <div className={styles.details}>
                    <div className="cf-field">
                      <label htmlFor="cf-site-title">Site Title</label>
                      <input id="cf-site-title" className="cf-input" value={siteTitle} onChange={(e) => setSiteTitle(e.target.value)} maxLength={255} required />
                    </div>
                    <div className="cf-field">
                      <label htmlFor="cf-site-description">Site Description</label>
                      <textarea id="cf-site-description" className="cf-input" rows={2} value={siteDescription} onChange={(e) => setSiteDescription(e.target.value)} maxLength={500} />
                    </div>
                  </div>
                </section>

                <section className={styles.section} aria-labelledby="settings-branding">
                  <div className={styles.sectionTop}>
                    <div className={styles.sectionHeading}>
                      <h3 id="settings-branding">Branding</h3>
                      <p>Manage separate website logos and browser tab icons for light and dark mode.</p>
                    </div>
                    <Link href="/admin/homepage" className="cf-button cf-button-small">Manage Homepage Sections</Link>
                  </div>
                  <div className={styles.branding}>
                    <div className={styles.asset}>
                      <AdminImageUploadField id="cf-favicon" label="Light Mode Favicon" value={faviconUrl} onChange={setFaviconUrl} folder="Branding" previewMode="contain" placeholder="/images/favicon.png" />
                    </div>
                    <div className={styles.asset + ' ' + styles.logo}>
                      <AdminImageUploadField id="cf-site-logo" label="Light Mode Logo" value={logoUrl} onChange={setLogoUrl} folder="Branding" previewMode="contain" placeholder="/images/logo.svg" />
                    </div>
                  </div>
                  <div className={styles.branding}>
                    <div className={styles.asset + ' ' + styles.darkAsset}>
                      <AdminImageUploadField id="cf-dark-favicon" label="Dark Mode Favicon" value={darkFaviconUrl} onChange={setDarkFaviconUrl} folder="Branding" previewMode="contain" placeholder="Choose dark mode favicon" />
                    </div>
                    <div className={styles.asset + ' ' + styles.logo + ' ' + styles.darkAsset}>
                      <AdminImageUploadField id="cf-dark-logo" label="Dark Mode Logo" value={darkLogoUrl} onChange={setDarkLogoUrl} folder="Branding" previewMode="contain" placeholder="Choose dark mode logo" />
                    </div>
                  </div>
                  <p className={styles.note}>Leave a dark mode image empty to reuse its light mode image. Removing a light mode image hides it when no dark mode image is set.</p>
                </section>

                <section className={styles.section} aria-labelledby="settings-preferences">
                  <div className={styles.sectionHeading}>
                    <h3 id="settings-preferences">Preferences</h3>
                    <p>Choose the admin theme and whether search engines can index the site.</p>
                  </div>
                  <div className={styles.preferences}>
                    <div className="cf-field">
                      <label htmlFor="cf-default-theme">Default Admin Theme</label>
                      <select id="cf-default-theme" className="cf-input" value={defaultTheme} onChange={(e) => setDefaultTheme(e.target.value as "light" | "dark" | "system")}>
                        <option value="light">Light</option>
                        <option value="dark">Dark</option>
                        <option value="system">System</option>
                      </select>
                    </div>
                    <label className={'cf-check ' + styles.indexing} htmlFor="cf-seo-index">
                      <input id="cf-seo-index" type="checkbox" className="cf-check-input" checked={seoIndex} onChange={(e) => setSeoIndex(e.target.checked)} />
                      Allow search engine indexing
                    </label>
                  </div>
                </section>

                <div className={styles.footer}>
                  <p className={styles.note}>Save to apply your changes.</p>
                  <button type="submit" className="cf-button cf-button-primary">
                    <AdminOutlineIcon name="check" size={17} /> {action === "save" ? "Saving settings." : "Save Settings"}
                  </button>
                </div>
              </fieldset>
            </form>
          )}
        </section>

        <section className="cf-panel cf-cache-settings" id="cache" aria-label="Site Cache">
          <AdminPanelHeader title="Site Cache" icon="database" />
          <div className={"cf-panel-body " + styles.cacheBody}>
            <p className="cf-panel-copy">Clear cached pages and content so visitors see the latest version of the site.</p>
            <button type="button" className="cf-button" onClick={onGlobalCacheClear} disabled={Boolean(action)}>
              <AdminOutlineIcon name="refresh" size={17} className={action === "cache" ? "cf-spinning" : undefined} />
              {action === "cache" ? "Clearing cache…" : "Clear Site Cache"}
            </button>
          </div>
        </section>
      </div>
      </>}
    </div>
  );
}
