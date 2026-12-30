"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  defaultFooterConfig,
  manualInstagramItems,
  type FooterInstagramItem,
  defaultSiteContact,
  footerConfigSchema,
  siteContactSchema,
  type FooterConfig,
  type SiteContactConfig
} from "@/backend/src/site-config";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminImageUploadField } from "@/components/admin/AdminImageUploadField";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, type AdminMessage } from "@/components/admin/AdminPage";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";

type InstagramItem = FooterInstagramItem;
type InstagramSlot = InstagramItem & { slotId: number };

export default function FooterManagementPage() {
  const settings = useAdminResource<{
    settings: { footer_config?: FooterConfig; site_contact?: SiteContactConfig };
  }>("/api/admin/settings");

  const [footer, setFooter] = useState<FooterConfig>(defaultFooterConfig);
  const nextSlot = useRef(0);
  const [instagramSlots, setInstagramSlots] = useState<InstagramSlot[]>([]);
  const [contact, setContact] = useState<SiteContactConfig>(defaultSiteContact);
  const [message, setMessage] = useState<AdminMessage>();
  const [saving, setSaving] = useState(false);
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    if (!settings.data) return;
    if (settings.data.settings.footer_config) {
      const p = footerConfigSchema.safeParse(settings.data.settings.footer_config);
      if (p.success) {
        setFooter(p.data);
        const items = manualInstagramItems(p.data.instagram_items);
        const start = nextSlot.current;
        nextSlot.current += items.length;
        setInstagramSlots(items.map((item, index) => ({ ...item, slotId: start + index })));
      }
    }
    if (settings.data.settings.site_contact) {
      const c = siteContactSchema.safeParse(settings.data.settings.site_contact);
      if (c.success) setContact(c.data);
    }
    setInitialized(true);
  }, [settings.data]);

  function addColumn() {
    setFooter((prev) => ({
      ...prev,
      columns: [
        ...prev.columns,
        { id: `col-${Date.now()}`, title: "Quick Links", links: [{ id: `lnk-${Date.now()}`, label: "About", href: "/about", external: false }] }
      ]
    }));
  }

  function updateInstagram(slotId: number, change: Partial<InstagramItem>) {
    setInstagramSlots((previous) => previous.map((item) => item.slotId === slotId ? { ...item, ...change } : item));
  }

  function addInstagramImage() {
    const slotId = nextSlot.current++;
    setInstagramSlots((previous) => previous.length < 12 ? [...previous, { slotId, imageUrl: "", alt: "", href: "" }] : previous);
  }

  function updateFooter(change: Partial<FooterConfig>) {
    setFooter((previous) => ({ ...previous, ...change }));
  }

  function addColumnLink(colIdx: number) {
    setFooter((prev) => ({
      ...prev,
      columns: prev.columns.map((c, i) =>
        i === colIdx ? { ...c, links: [...c.links, { id: `lnk-${Date.now()}`, label: "Link", href: "/", external: false }] } : c
      )
    }));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setMessage(undefined);
    const pf = footerConfigSchema.safeParse({
      ...footer,
      instagram_items: instagramSlots
        .filter(({ imageUrl }) => Boolean(imageUrl.trim()))
        .map(({ imageUrl, alt, href }) => ({ imageUrl: imageUrl.trim(), alt, href }))
    });
    const pc = siteContactSchema.safeParse(contact);
    if (!pf.success || !pc.success) {
      setMessage({
        text: pf.error?.issues.find((issue) => issue.path[0] === "facebook_page_url")?.message
          ?? "Check footer and contact fields before saving.",
        error: true
      });
      return;
    }
    setSaving(true);
    try {
      await adminFetch("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({ footer_config: pf.data, site_contact: pc.data })
      });
      setMessage({ text: "Footer and contact settings saved to the website." });
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not save footer settings.", error: true });
    } finally {
      setSaving(false);
    }
  }

  if (!initialized) return (
    <div className="cf-workspace">
      <AdminPageHeader title="Footer" />
      <AdminResult loading={!settings.error} error={settings.error} reload={settings.reload} empty="Footer settings are unavailable" icon="globe">{null}</AdminResult>
    </div>
  );

  return (
    <form className="cf-workspace" onSubmit={save}>
      <AdminPageHeader
        title="Footer"
        description="Configure footer branding, link columns, contact details, copyright, CTA, and visibility."
        actions={
          <button type="submit" className="cf-button cf-button-primary" disabled={saving}>
            <AdminOutlineIcon name="check" size={16} /> {saving ? "Saving…" : "Save Footer Settings"}
          </button>
        }
      />
      {message && <AdminFeedback message={message} />}

      <section className="cf-panel">
        <AdminPanelHeader title="Social Feed" icon="image" />
        <div className="cf-panel-body cf-form-stack">
          <h3 className="h6 mb-0">Instagram</h3>
          <label className="d-flex align-items-center gap-2">
            <input type="checkbox" checked={footer.show_instagram} onChange={(event) => updateFooter({ show_instagram: event.currentTarget.checked })} />
            <span>Show Instagram feed</span>
          </label>
          <div className="cf-field-pair">
            <label className="cf-field"><span>Button label</span><input className="cf-input" maxLength={80} value={footer.instagram_label} onChange={(event) => updateFooter({ instagram_label: event.currentTarget.value })} /></label>
            <label className="cf-field"><span>Instagram profile URL</span><input className="cf-input" maxLength={500} placeholder="https://www.instagram.com/your-profile/" value={footer.instagram_url.startsWith("#") ? "" : footer.instagram_url} onChange={(event) => updateFooter({ instagram_url: event.currentTarget.value })} /></label>
          </div>
          <div>
            <h3 className="h6 mb-2">Manual Instagram images</h3>
            <div className="cf-form-stack mt-3">
              <div>
                <button type="button" className="cf-button cf-button-small" disabled={instagramSlots.length >= 12} onClick={addInstagramImage}>
                  <AdminOutlineIcon name="plus" size={14} /> Add image
                </button>
              </div>
              {instagramSlots.length === 0 && <p className="cf-muted mb-0">No manual images added.</p>}
              <div className="cf-field-pair">
                {instagramSlots.map((item, index) => (
                  <div key={item.slotId} className="cf-form-stack cf-flat-section rounded p-3">
                    <AdminImageUploadField id={`instagram-image-${item.slotId}`} label={`Image ${index + 1}`} value={item.imageUrl} onChange={(imageUrl) => updateInstagram(item.slotId, { imageUrl })} folder="Instagram" />
                    <label className="cf-field"><span>Image description</span><input className="cf-input" maxLength={120} value={item.alt} onChange={(event) => updateInstagram(item.slotId, { alt: event.target.value })} /></label>
                    <label className="cf-field"><span>Destination URL (optional)</span><input className="cf-input" maxLength={500} value={item.href} onChange={(event) => updateInstagram(item.slotId, { href: event.target.value })} /></label>
                    <div><button type="button" className="cf-button cf-button-small cf-button-danger" aria-label={`Remove image ${index + 1}`} onClick={() => setInstagramSlots((previous) => previous.filter((slot) => slot.slotId !== item.slotId))}>Remove image</button></div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <hr />
          <h3 className="h6 mb-0">Facebook</h3>
          <label className="d-flex align-items-center gap-2">
            <input type="checkbox" checked={footer.show_facebook} onChange={(event) => updateFooter({ show_facebook: event.currentTarget.checked })} />
            <span>Show Facebook timeline</span>
          </label>
          <label className="cf-field">
            <span>Public Facebook Page URL</span>
            <input className="cf-input" type="url" maxLength={500} required={footer.show_facebook}
              placeholder="https://www.facebook.com/your-page"
              value={footer.facebook_page_url}
              onChange={(event) => updateFooter({ facebook_page_url: event.currentTarget.value })} />
            <small className="cf-muted">Paste your Page link and save. Visitors can load the latest posts from Facebook.</small>
          </label>
        </div>
      </section>

      <div className="cf-detail-grid cf-detail-grid-form-first">
        <section className="cf-panel">
          <AdminPanelHeader title="Footer Details & Contact Info" icon="settings" />
          <div className="cf-panel-body cf-form-stack">
            <label className="d-flex align-items-center gap-2">
              <input type="checkbox" checked={footer.visible} onChange={(e) => setFooter((p) => ({ ...p, visible: e.target.checked }))} />
              <span>Show Footer</span>
            </label>
            <label className="d-flex align-items-center gap-2">
              <input type="checkbox" checked={footer.show_social} onChange={(e) => setFooter((p) => ({ ...p, show_social: e.target.checked }))} />
              <span>Show Social Icons in Footer</span>
            </label>
            <AdminImageUploadField
              id="ftr-logo"
              label="Footer Logo"
              value={footer.logo_url}
              onChange={(url) => setFooter((p) => ({ ...p, logo_url: url }))}
              folder="Branding"
              previewMode="contain"
              placeholder="/images/logo.svg"
            />
            <div className="cf-field">
              <label htmlFor="ftr-desc">Footer Description</label>
              <textarea id="ftr-desc" className="cf-input" rows={2} value={footer.description} onChange={(e) => setFooter((p) => ({ ...p, description: e.target.value }))} />
            </div>
            <div className="cf-field">
              <label htmlFor="ftr-copy">Copyright Text</label>
              <input id="ftr-copy" className="cf-input" value={footer.copyright_text} onChange={(e) => setFooter((p) => ({ ...p, copyright_text: e.target.value }))} />
            </div>

            <hr />
            <div className="cf-field">
              <label htmlFor="cnt-email">Contact Email</label>
              <input id="cnt-email" className="cf-input" value={contact.email} onChange={(e) => setContact((p) => ({ ...p, email: e.target.value }))} />
            </div>
            <div className="cf-field">
              <label htmlFor="cnt-phone">Contact Phone</label>
              <input id="cnt-phone" className="cf-input" value={contact.phone} onChange={(e) => setContact((p) => ({ ...p, phone: e.target.value }))} />
            </div>
            <div className="cf-field">
              <label htmlFor="cnt-loc">Address / Location</label>
              <input id="cnt-loc" className="cf-input" value={contact.location} onChange={(e) => setContact((p) => ({ ...p, location: e.target.value }))} />
            </div>
            <div className="cf-field">
              <label htmlFor="cnt-news">Sidebar Newsletter Headline</label>
              <input id="cnt-news" className="cf-input" value={contact.newsletter_headline} onChange={(e) => setContact((p) => ({ ...p, newsletter_headline: e.target.value }))} />
            </div>
            <div className="cf-field">
              <label htmlFor="cnt-about">Sidebar About Widget Text</label>
              <textarea id="cnt-about" className="cf-input" rows={3} value={contact.about_widget_text} onChange={(e) => setContact((p) => ({ ...p, about_widget_text: e.target.value }))} />
            </div>
          </div>
        </section>

        <section className="cf-panel">
          <AdminPanelHeader
            title="Footer Columns & CTA"
            icon="globe"
            action={
              <button type="button" className="cf-button cf-button-small" onClick={addColumn}>
                <AdminOutlineIcon name="plus" size={14} /> Add Column
              </button>
            }
          />
          <div className="cf-panel-body cf-form-stack">
            <label className="d-flex align-items-center gap-2">
              <input type="checkbox" checked={footer.cta_enabled} onChange={(e) => setFooter((p) => ({ ...p, cta_enabled: e.target.checked }))} />
              <span>Enable Footer CTA Banner</span>
            </label>
            {footer.cta_enabled && (
              <div className="row g-2 cf-flat-section rounded p-2">
                <div className="col-md-4">
                  <input className="cf-input" placeholder="CTA Title" value={footer.cta_title} onChange={(e) => setFooter((p) => ({ ...p, cta_title: e.target.value }))} />
                </div>
                <div className="col-md-4">
                  <input className="cf-input" placeholder="Button Label" value={footer.cta_button_label} onChange={(e) => setFooter((p) => ({ ...p, cta_button_label: e.target.value }))} />
                </div>
                <div className="col-md-4">
                  <input className="cf-input" placeholder="Button URL" value={footer.cta_button_url} onChange={(e) => setFooter((p) => ({ ...p, cta_button_url: e.target.value }))} />
                </div>
              </div>
            )}

            {footer.columns.length === 0 ? (
              <p className="cf-muted">No custom footer columns added yet. Click Add Column to create link groups.</p>
            ) : (
              footer.columns.map((col, colIdx) => (
                <div key={col.id} className="cf-flat-section rounded p-3">
                  <div className="d-flex gap-2 align-items-center mb-2">
                    <input
                      className="cf-input"
                      value={col.title}
                      onChange={(e) =>
                        setFooter((p) => ({
                          ...p,
                          columns: p.columns.map((c, i) => (i === colIdx ? { ...c, title: e.target.value } : c))
                        }))
                      }
                    />
                    <button type="button" className="cf-button cf-button-small" onClick={() => addColumnLink(colIdx)}>+ Link</button>
                    <button
                      type="button"
                      className="cf-button cf-button-small cf-button-danger"
                      onClick={() => setFooter((p) => ({ ...p, columns: p.columns.filter((_, i) => i !== colIdx) }))}
                    >
                      Remove
                    </button>
                  </div>
                  {col.links.map((lnk, lIdx) => (
                    <div key={lnk.id} className="row g-2 align-items-center mb-2">
                      <div className="col-md-4">
                        <input
                          className="cf-input"
                          value={lnk.label}
                          onChange={(e) =>
                            setFooter((p) => ({
                              ...p,
                              columns: p.columns.map((c, i) =>
                                i === colIdx
                                  ? { ...c, links: c.links.map((l, li) => (li === lIdx ? { ...l, label: e.target.value } : l)) }
                                  : c
                              )
                            }))
                          }
                        />
                      </div>
                      <div className="col-md-5">
                        <input
                          className="cf-input"
                          value={lnk.href}
                          onChange={(e) =>
                            setFooter((p) => ({
                              ...p,
                              columns: p.columns.map((c, i) =>
                                i === colIdx
                                  ? { ...c, links: c.links.map((l, li) => (li === lIdx ? { ...l, href: e.target.value } : l)) }
                                  : c
                              )
                            }))
                          }
                        />
                      </div>
                      <div className="col-md-3 d-flex gap-2 align-items-center">
                        <label className="small d-flex align-items-center gap-1">
                          <input
                            type="checkbox"
                            checked={lnk.external}
                            onChange={(e) =>
                              setFooter((p) => ({
                                ...p,
                                columns: p.columns.map((c, i) =>
                                  i === colIdx
                                    ? { ...c, links: c.links.map((l, li) => (li === lIdx ? { ...l, external: e.target.checked } : l)) }
                                    : c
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
                            setFooter((p) => ({
                              ...p,
                              columns: p.columns.map((c, i) =>
                                i === colIdx ? { ...c, links: c.links.filter((_, li) => li !== lIdx) } : c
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
              ))
            )}
          </div>
        </section>
      </div>
    </form>
  );
}
