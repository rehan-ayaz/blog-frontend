"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  defaultHeaderConfig,
  headerConfigSchema,
  type HeaderConfig
} from "@/backend/src/site-config";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminImageUploadField } from "@/components/admin/AdminImageUploadField";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, type AdminMessage } from "@/components/admin/AdminPage";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";

export default function HeaderManagementPage() {
  const settings = useAdminResource<{ settings: { header_config?: HeaderConfig } }>("/api/admin/settings");
  const [config, setConfig] = useState<HeaderConfig>(defaultHeaderConfig);
  const [message, setMessage] = useState<AdminMessage>();
  const [saving, setSaving] = useState(false);


  useEffect(() => {
    if (settings.data?.settings.header_config) {
      const parsed = headerConfigSchema.safeParse(settings.data.settings.header_config);
      if (parsed.success) setConfig(parsed.data);
    }
  }, [settings.data]);

  function addMenuItem() {
    setConfig((prev) => ({
      ...prev,
      menu_items: [
        ...prev.menu_items,
        {
          id: `menu-${Date.now()}`,
          label: "New Link",
          href: "/",
          external: false,
          enabled: true,
          children: []
        }
      ]
    }));
  }

  function moveMenuItem(index: number, dir: -1 | 1) {
    setConfig((prev) => {
      const next = [...prev.menu_items];
      const target = index + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target]!, next[index]!];
      return { ...prev, menu_items: next };
    });
  }

  function removeMenuItem(index: number) {
    setConfig((prev) => ({
      ...prev,
      menu_items: prev.menu_items.filter((_, i) => i !== index)
    }));
  }

  function addSubItem(menuIndex: number) {
    setConfig((prev) => ({
      ...prev,
      menu_items: prev.menu_items.map((m, i) =>
        i === menuIndex
          ? {
              ...m,
              children: [
                ...m.children,
                { id: `sub-${Date.now()}`, label: "Submenu Link", href: "/", external: false }
              ]
            }
          : m
      )
    }));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setMessage(undefined);
    const parsed = headerConfigSchema.safeParse(config);
    if (!parsed.success) {
      setMessage({ text: "Please check header fields before saving.", error: true });
      return;
    }
    setSaving(true);
    try {
      await adminFetch("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({ header_config: parsed.data })
      });
      setMessage({ text: "Header settings saved and published to the website." });
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not save header settings.", error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="cf-workspace" onSubmit={save}>
      <AdminPageHeader
        title="Header"
        description="Manage the website logo, navigation menus, dropdowns, CTA button, and header visibility."
        actions={
          <button type="submit" className="cf-button cf-button-primary" disabled={saving}>
            <AdminOutlineIcon name="check" size={16} /> {saving ? "Saving…" : "Save Header Settings"}
          </button>
        }
      />

      {message && <AdminFeedback message={message} />}

      <div className="cf-detail-grid cf-detail-grid-form-first">
        <section className="cf-panel">
          <AdminPanelHeader title="Logo & Visibility" icon="image" />
          <div className="cf-panel-body cf-form-stack">
            <AdminImageUploadField
              id="hdr-logo-url"
              label="Header Logo"
              value={config.logo_url}
              onChange={(url) => setConfig((p) => ({ ...p, logo_url: url }))}
              folder="Branding"
              previewMode="contain"
              placeholder="/images/logo.svg"
              required
            />
            <div className="cf-field">
              <label htmlFor="hdr-logo-alt">Logo Alt Text</label>
              <input
                id="hdr-logo-alt"
                className="cf-input"
                value={config.logo_alt}
                onChange={(e) => setConfig((p) => ({ ...p, logo_alt: e.target.value }))}
                required
              />
            </div>
            <div className="cf-field">
              <label htmlFor="hdr-logo-link">Logo Destination URL</label>
              <input
                id="hdr-logo-link"
                className="cf-input"
                value={config.logo_link}
                onChange={(e) => setConfig((p) => ({ ...p, logo_link: e.target.value }))}
                required
              />
            </div>
            <label className="d-flex align-items-center gap-2">
              <input type="checkbox" checked={config.show_search} onChange={(e) => setConfig((p) => ({ ...p, show_search: e.target.checked }))} />
              <span>Show Search Button</span>
            </label>
            <label className="d-flex align-items-center gap-2">
              <input type="checkbox" checked={config.show_social} onChange={(e) => setConfig((p) => ({ ...p, show_social: e.target.checked }))} />
              <span>Show Header Social Links</span>
            </label>
            <label className="d-flex align-items-center gap-2">
              <input type="checkbox" checked={config.show_menu_button} onChange={(e) => setConfig((p) => ({ ...p, show_menu_button: e.target.checked }))} />
              <span>Show Off-Canvas Menu Button</span>
            </label>

            <hr />
            <label className="d-flex align-items-center gap-2">
              <input type="checkbox" checked={config.cta_enabled} onChange={(e) => setConfig((p) => ({ ...p, cta_enabled: e.target.checked }))} />
              <span>Enable Header CTA Button</span>
            </label>
            {config.cta_enabled && (
              <>
                <div className="cf-field">
                  <label htmlFor="hdr-cta-label">CTA Label</label>
                  <input id="hdr-cta-label" className="cf-input" value={config.cta_label} onChange={(e) => setConfig((p) => ({ ...p, cta_label: e.target.value }))} />
                </div>
                <div className="cf-field">
                  <label htmlFor="hdr-cta-url">CTA URL</label>
                  <input id="hdr-cta-url" className="cf-input" value={config.cta_url} onChange={(e) => setConfig((p) => ({ ...p, cta_url: e.target.value }))} />
                </div>
                <label className="d-flex align-items-center gap-2">
                  <input type="checkbox" checked={config.cta_external} onChange={(e) => setConfig((p) => ({ ...p, cta_external: e.target.checked }))} />
                  <span>Open CTA in New Tab</span>
                </label>
              </>
            )}
          </div>
        </section>

        <section className="cf-panel">
          <AdminPanelHeader
            title="Navigation Menu & Dropdowns"
            icon="globe"
            action={
              <button type="button" className="cf-button cf-button-small" onClick={addMenuItem}>
                <AdminOutlineIcon name="plus" size={14} /> Add Menu Item
              </button>
            }
          />
          <div className="cf-panel-body cf-form-stack">
            {config.menu_items.map((item, idx) => (
              <div key={item.id} className="cf-flat-section rounded p-3">
                <div className="row g-2 align-items-end">
                  <div className="col-md-4">
                    <label className="small">Label</label>
                    <input
                      className="cf-input"
                      value={item.label}
                      onChange={(e) =>
                        setConfig((p) => ({
                          ...p,
                          menu_items: p.menu_items.map((m, i) => (i === idx ? { ...m, label: e.target.value } : m))
                        }))
                      }
                    />
                  </div>
                  <div className="col-md-4">
                    <label className="small">URL</label>
                    <input
                      className="cf-input"
                      value={item.href}
                      onChange={(e) =>
                        setConfig((p) => ({
                          ...p,
                          menu_items: p.menu_items.map((m, i) => (i === idx ? { ...m, href: e.target.value } : m))
                        }))
                      }
                    />
                  </div>
                  <div className="col-md-4 d-flex gap-1 justify-content-end">
                    <button type="button" className="cf-button cf-button-small" onClick={() => moveMenuItem(idx, -1)} disabled={idx === 0}>↑</button>
                    <button type="button" className="cf-button cf-button-small" onClick={() => moveMenuItem(idx, 1)} disabled={idx === config.menu_items.length - 1}>↓</button>
                    <button type="button" className="cf-button cf-button-small" onClick={() => addSubItem(idx)}>+ Sub</button>
                    <button type="button" className="cf-button cf-button-small cf-button-danger" onClick={() => removeMenuItem(idx)}>Delete</button>
                  </div>
                </div>
                <div className="d-flex gap-3 mt-2 small">
                  <label className="d-flex align-items-center gap-1">
                    <input
                      type="checkbox"
                      checked={item.enabled}
                      onChange={(e) =>
                        setConfig((p) => ({
                          ...p,
                          menu_items: p.menu_items.map((m, i) => (i === idx ? { ...m, enabled: e.target.checked } : m))
                        }))
                      }
                    />
                    Visible
                  </label>
                  <label className="d-flex align-items-center gap-1">
                    <input
                      type="checkbox"
                      checked={item.external}
                      onChange={(e) =>
                        setConfig((p) => ({
                          ...p,
                          menu_items: p.menu_items.map((m, i) => (i === idx ? { ...m, external: e.target.checked } : m))
                        }))
                      }
                    />
                    External URL
                  </label>
                </div>

                {item.children.length > 0 && (
                  <div className="mt-2 ps-3 border-start">
                    {item.children.map((sub, sIdx) => (
                      <div key={sub.id} className="row g-2 align-items-center mb-2">
                        <div className="col-md-4">
                          <input
                            className="cf-input"
                            placeholder="Submenu label"
                            value={sub.label}
                            onChange={(e) =>
                              setConfig((p) => ({
                                ...p,
                                menu_items: p.menu_items.map((m, i) =>
                                  i === idx
                                    ? {
                                        ...m,
                                        children: m.children.map((c, ci) =>
                                          ci === sIdx ? { ...c, label: e.target.value } : c
                                        )
                                      }
                                    : m
                                )
                              }))
                            }
                          />
                        </div>
                        <div className="col-md-5">
                          <input
                            className="cf-input"
                            placeholder="/category/..."
                            value={sub.href}
                            onChange={(e) =>
                              setConfig((p) => ({
                                ...p,
                                menu_items: p.menu_items.map((m, i) =>
                                  i === idx
                                    ? {
                                        ...m,
                                        children: m.children.map((c, ci) =>
                                          ci === sIdx ? { ...c, href: e.target.value } : c
                                        )
                                      }
                                    : m
                                )
                              }))
                            }
                          />
                        </div>
                        <div className="col-md-3 d-flex gap-2 align-items-center">
                          <label className="small d-flex align-items-center gap-1">
                            <input
                              type="checkbox"
                              checked={sub.external}
                              onChange={(e) =>
                                setConfig((p) => ({
                                  ...p,
                                  menu_items: p.menu_items.map((m, i) =>
                                    i === idx
                                      ? {
                                          ...m,
                                          children: m.children.map((c, ci) =>
                                            ci === sIdx ? { ...c, external: e.target.checked } : c
                                          )
                                        }
                                      : m
                                  )
                                }))
                              }
                            />
                            Ext
                          </label>
                          <button
                            type="button"
                            className="cf-button cf-button-small cf-button-danger"
                            onClick={() =>
                              setConfig((p) => ({
                                ...p,
                                menu_items: p.menu_items.map((m, i) =>
                                  i === idx ? { ...m, children: m.children.filter((_, ci) => ci !== sIdx) } : m
                                )
                              }))
                            }
                          >
                            ×
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
    </form>
  );
}
