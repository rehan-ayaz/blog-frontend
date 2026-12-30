"use client";

import { useEffect, useState } from "react";
import { AdminFeedback, type AdminMessage } from "@/components/admin/AdminPage";
import { adminFetch } from "@/lib/admin-api";
import { legacyContactFormSlug, readContactFormSelection } from "@/backend/src/contact-form-selection";

type PublishedForm = { id: number; name: string; slug: string; status: "published" | "draft" };
const selectorValue = (value: unknown) => {
  const selection = readContactFormSelection(value);
  return selection === undefined ? "legacy" : selection === null ? "none" : String(selection);
};

export function ContactFormSelection({ savedValue, ready, onSaved }: {
  savedValue: unknown;
  ready: boolean;
  onSaved: () => void;
}) {
  const [selected, setSelected] = useState(selectorValue(savedValue));
  const [saved, setSaved] = useState(selectorValue(savedValue));
  const [forms, setForms] = useState<PublishedForm[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<AdminMessage>();

  useEffect(() => {
    if (!ready) return;
    setSelected(selectorValue(savedValue));
    setSaved(selectorValue(savedValue));
  }, [savedValue, ready]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(false);
    async function load() {
      const all = new Map<number, PublishedForm>();
      for (let page = 1; ; page++) {
        const result = await adminFetch<{items: PublishedForm[]; total: number}>(
          `/api/admin/forms?status=published&sort=name&dir=asc&page=${page}&limit=50`,
          { signal: controller.signal }
        );
        for (const form of result.items) if (form.status === "published") all.set(form.id, form);
        if (!result.items.length || page * 50 >= result.total) break;
      }
      if (!controller.signal.aborted) setForms([...all.values()]);
    }
    void load().catch(() => {
      if (!controller.signal.aborted) setLoadError(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [retry]);

  const selectedId = Number(selected);
  const available = forms.some(form => form.id === selectedId);
  const unavailable = !loading && !loadError && selected !== "legacy" && selected !== "none" && !available;
  const defaultAvailable = forms.some(form => form.slug === legacyContactFormSlug);

  async function save() {
    if (!ready || saving || selected === saved || (selected !== "none" && !available)) return;
    setMessage(undefined);
    setSaving(true);
    try {
      await adminFetch("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({ contact_form_id: selected === "none" ? null : selectedId })
      });
      setSaved(selected);
      setMessage({text: "Contact form selection saved."});
      onSaved();
    } catch (error) {
      setMessage({text: error instanceof Error ? error.message : "Could not save contact form selection.", error: true});
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="cf-field">
      <label htmlFor="pg-contact-form">Contact page form</label>
      <select id="pg-contact-form" className="cf-input" value={selected} disabled={!ready || loading || loadError || saving}
        onChange={event => { setSelected(event.target.value); setMessage(undefined); }}>
        {saved === "legacy" && <option value="legacy">Existing default ({defaultAvailable ? "Contact Inquiry" : "unavailable"})</option>}
        <option value="none">No form</option>
        {(unavailable || (selected !== "legacy" && selected !== "none" && !available)) && <option value={selected} disabled>Selected form unavailable</option>}
        {forms.map(form => <option key={form.id} value={form.id}>{form.name} ({form.slug})</option>)}
      </select>
      <small className="cf-muted">Choose any published form. Its fields and notification settings are managed in Forms. If unpublished or deleted, the form is hidden from Contact.</small>
      {loading && <small role="status">Loading published forms…</small>}
      {loadError && <div><small role="alert">Could not load published forms. </small><button type="button" className="cf-button cf-button-small" onClick={() => setRetry(value => value + 1)}>Retry</button></div>}
      {unavailable && <small role="status">This form is not published or no longer exists. Select another form or No form.</small>}
      {message && <AdminFeedback message={message} />}
      <div>
        <button className="cf-button cf-button-primary" type="button" disabled={!ready || loading || loadError || saving || selected === saved || (selected !== "none" && !available)} onClick={() => void save()}>
          {saving ? "Saving form…" : "Save form selection"}
        </button>
      </div>
    </div>
  );
}