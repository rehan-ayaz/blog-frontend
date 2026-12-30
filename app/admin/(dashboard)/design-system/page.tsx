"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { defaultDesignSystem, designFonts, designSystemSchema, type DesignFont, type DesignSystem } from "@/backend/src/design-system";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, type AdminMessage } from "@/components/admin/AdminPage";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";
import { designVariables, fontOptions, readDesignSystem } from "@/lib/design-system";

const colors = [
  ["primary", "Primary"],
  ["heading", "Headings"],
  ["text", "Body Text"],
  ["background", "Canvas"],
  ["surface", "Surface"]
] as const;

const fonts = [["bodyFont", "Body Font"], ["headingFont", "Heading Font"]] as const;
const statusColors = [["success", "Success"], ["danger", "Error"], ["warning", "Warning"]] as const;
const darkColors = [
  ["primary", "Primary"], ["accent", "Links & Focus"], ["heading", "Headings"], ["text", "Body Text"], ["muted", "Muted Text"],
  ["background", "Canvas"], ["surface", "Surface"], ["section", "Section Background"], ["field", "Form Fields"],
  ["border", "Borders"], ["overlay", "Image Overlay"], ["overlayText", "Text on Images"]
] as const;

function ColorField({ id, label, value, disabled, onChange }: { id: string; label: string; value: string; disabled?: boolean; onChange: (value: string) => void }) {
  return (
    <div className="cf-field">
      <label htmlFor={id}>{label}</label>
      <div className="cf-color-control">
        <input id={id} type="color" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
        <code>{value.toUpperCase()}</code>
      </div>
    </div>
  );
}

function DesignPreview({ design, mode }: { design: DesignSystem; mode: "site" | "site-dark" | "admin" | "dark" }) {
  return (
    <div className="cf-design-sample" data-preview={mode} style={designVariables(design)}>
      <strong>{mode === "site" ? "Website Preview" : mode === "site-dark" ? "Website Dark Preview" : mode === "dark" ? "Dark Mode" : "Light Mode"}</strong>
      <p>Sample body text</p>
      <span>Primary</span>
      {(mode === "site" || mode === "site-dark") && <div className="cf-design-section-sample">Section background</div>}
    </div>
  );
}

export default function DesignSystemPage() {
  const router = useRouter();
  const settings = useAdminResource<{ settings: { design_system?: unknown } }>("/api/admin/settings");
  const [draft, setDraft] = useState<DesignSystem>();
  const [feedback, setFeedback] = useState<AdminMessage>();
  const [saving, setSaving] = useState(false);
  const design = draft ?? readDesignSystem(settings.data?.settings.design_system);

  function update<T extends keyof DesignSystem, K extends keyof DesignSystem[T]>(target: T, key: K, value: DesignSystem[T][K]) {
    setDraft((current) => {
      const source = current ?? design;
      return { ...source, [target]: { ...source[target], [key]: value } };
    });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setFeedback(undefined);
    const parsed = designSystemSchema.safeParse(design);
    if (!parsed.success) {
      setFeedback({ text: "Check the selected colors and fonts.", error: true });
      return;
    }

    setSaving(true);
    try {
      await adminFetch("/api/admin/settings", { method: "PUT", body: JSON.stringify({ design_system: parsed.data }) });
      setDraft(parsed.data);
      for (const [property, value] of Object.entries(designVariables(parsed.data))) {
        document.body.style.setProperty(property, value);
      }
      router.refresh();
      setFeedback({ text: "Design settings saved for the admin panel and website." });
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : "Could not save the design settings.", error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="cf-workspace" onSubmit={save}>
      <AdminPageHeader title="Design Settings" description="Manage global colors and typography for the public website and admin panel."
        actions={<>
          <button type="button" className="cf-button" disabled={saving || !settings.data} onClick={() => { setDraft(defaultDesignSystem); setFeedback(undefined); }}>
            <AdminOutlineIcon name="refresh" size={16} /> Reset Defaults
          </button>
          <button type="submit" className="cf-button cf-button-primary" disabled={saving || !settings.data}>
            <AdminOutlineIcon name="check" size={17} /> {saving ? "Saving…" : "Save Design"}
          </button>
        </>} />
      {feedback && <AdminFeedback message={feedback} />}

      {settings.data ? (
        <fieldset className="cf-design-grid" disabled={saving}>
          {(["site", "admin"] as const).map((target) => {
            const isAdmin = target === "admin";
            const followsSite = isAdmin && design.admin.followSitePrimary;
            return (
              <section key={target} className="cf-panel" aria-label={isAdmin ? "Admin panel design" : "Website design"}>
                <AdminPanelHeader title={isAdmin ? "Admin Panel" : "Website"} icon={isAdmin ? "palette" : "website"} />
                <div className="cf-panel-body cf-form-stack">
                  {isAdmin && (
                    <label className="cf-check"><input type="checkbox" className="cf-check-input" checked={design.admin.followSitePrimary}
                      onChange={(event) => update("admin", "followSitePrimary", event.target.checked)} /> Use Website Primary Color</label>
                  )}
                  <div className="cf-field-grid">
                    {colors.map(([key, label]) => (
                      <ColorField key={key} id={target + "-color-" + key} label={label}
                        value={key === "primary" && followsSite ? design.site.primary : design[target][key]}
                        disabled={key === "primary" && followsSite} onChange={(value) => update(target, key, value)} />
                    ))}
                    {!isAdmin && <ColorField id="site-color-section" label="Section Background" value={design.site.section}
                      onChange={(value) => update("site", "section", value)} />}
                    {!isAdmin && statusColors.map(([key, label]) => <ColorField key={key} id={"site-color-" + key}
                      label={label} value={design.site[key]} onChange={(value) => update("site", key, value)} />)}
                    {isAdmin && <>
                      <ColorField id="admin-dark-canvas" label="Dark Canvas" value={design.admin.darkBackground} onChange={(value) => update("admin", "darkBackground", value)} />
                      <ColorField id="admin-dark-surface" label="Dark Surface" value={design.admin.darkSurface} onChange={(value) => update("admin", "darkSurface", value)} />
                    </>}
                  </div>
                  <div className="cf-field-pair">
                    {fonts.map(([key, label]) => (
                      <div key={key} className="cf-field">
                        <label htmlFor={target + "-" + key}>{label}</label>
                        <select id={target + "-" + key} className="cf-input" value={design[target][key]} onChange={(event) => update(target, key, event.target.value as DesignFont)}>
                          {designFonts.map((font) => <option key={font} value={font}>{fontOptions[font].label}</option>)}
                        </select>
                      </div>
                    ))}
                  </div>
                  {isAdmin ? <div className="cf-field-pair"><DesignPreview design={design} mode="admin" /><DesignPreview design={design} mode="dark" /></div>
                    : <>
                      <DesignPreview design={design} mode="site" />
                      <fieldset className="cf-form-stack cf-website-dark-colors">
                        <legend>Website Dark Mode</legend>
                        <div className="cf-field-grid">
                          {darkColors.map(([key, label]) => <ColorField key={key} id={"site-dark-" + key} label={label}
                            value={design.site.dark[key]} onChange={(value) => setDraft((current) => {
                              const source = current ?? design;
                              return { ...source, site: { ...source.site, dark: { ...source.site.dark, [key]: value } } };
                            })} />)}
                        </div>
                      </fieldset>
                      <DesignPreview design={design} mode="site-dark" />
                    </>}
                </div>
              </section>
            );
          })}
        </fieldset>
      ) : (
        <section className="cf-panel" aria-label="Saved design" aria-busy={settings.loading}>
          <AdminResult {...settings} empty="No design settings available" icon="palette">{null}</AdminResult>
        </section>
      )}
    </form>
  );
}
