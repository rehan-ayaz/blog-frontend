"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, type AdminMessage } from "@/components/admin/AdminPage";
import { AdminSearchInput } from "@/components/admin/AdminSearchInput";
import { FormSubmissionsPanel } from "@/components/admin/FormSubmissionsPanel";
import { ListingSeoPreview } from "@/components/admin/ContentSeoFields";
import { formSeoFields } from "@/lib/public-metadata";
import { FormRenderer } from "@/components/public/FormRenderer";
import { fetchRecaptchaConfig } from "@/components/public/recaptcha";
import { connectedRecaptchaVersion, recaptchaVersionLabels, type RecaptchaVersion } from "@/backend/src/google/recaptcha-contracts";
import { adminFetch } from "@/lib/admin-api";
import {
  CHOICE_FIELD_TYPES,
  createFieldFromCatalog,
  DEFAULT_FORM_NOTIFICATIONS,
  DEFAULT_FORM_SETTINGS,
  DEFAULT_FORM_STYLING,
  FORM_FIELD_CATALOG,
  type FormCatalogItem,
  type FormFieldCategory,
  type FormFieldDef,
  type FormFullRecord,
  type FormNotificationsDef,
  type FormSettingsDef,
  type FormStepDef,
  type FormStylingDef,
} from "@/lib/forms";

type BuilderMode = "builder" | "settings" | "submissions";

const SIMPLE_FIELD_TYPES = new Set([
  "text",
  "textarea",
  "email",
  "number",
  "phone",
  "url",
  "date",
  "select",
  "radio",
  "checkbox",
  "yesno",
  "file",
  "image",
  "heading",
  "divider",
]);

const CATEGORY_LABELS: Array<{ key: FormFieldCategory; label: string }> = [
  { key: "basic", label: "Basic Fields" },
  { key: "choice", label: "Choice Fields" },
  { key: "advanced", label: "Upload & Layout" },
  { key: "security", label: "Security" },
];

export function FormBuilderWorkspace({
  formId,
  initialMode = "builder",
  onBack,
}: {
  formId: number;
  initialMode?: BuilderMode;
  onBack: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<AdminMessage>();
  const [mode, setMode] = useState<BuilderMode>(initialMode);

  const [formUid, setFormUid] = useState("");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<"published" | "draft">("draft");
  const [settings, setSettings] = useState<FormSettingsDef>(DEFAULT_FORM_SETTINGS);
  const [styling, setStyling] = useState<FormStylingDef>(DEFAULT_FORM_STYLING);
  const [notifications, setNotifications] = useState<FormNotificationsDef>(DEFAULT_FORM_NOTIFICATIONS);

  const [steps, setSteps] = useState<FormStepDef[]>([]);
  const [fields, setFields] = useState<FormFieldDef[]>([]);
  const [activeStepKey, setActiveStepKey] = useState("step-1");
  const [selectedFieldKey, setSelectedFieldKey] = useState<string | null>(null);

  const [fieldSearch, setFieldSearch] = useState("");
  const [dragCatalogItem, setDragCatalogItem] = useState<FormCatalogItem | null>(null);
  const [dragFieldKey, setDragFieldKey] = useState<string | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);

  const [captchaVersion, setCaptchaVersion] = useState<RecaptchaVersion>();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewViewport, setPreviewViewport] = useState<"desktop" | "tablet" | "mobile">("desktop");

  useEffect(() => {
    let active = true;
    setLoading(true);
    void adminFetch<{
      form: FormFullRecord;
      steps: FormStepDef[];
      fields: FormFieldDef[];
    }>(`/api/admin/forms/${formId}`)
      .then((res) => {
        if (!active) return;
        const f = res.form;
        setFormUid(f.form_uid);
        setName(f.name);
        setSlug(f.slug);
        setDescription(f.description || "");
        setStatus(f.status);
        setSettings({ ...DEFAULT_FORM_SETTINGS, ...(f.settings ?? {}) });
        setStyling({ ...DEFAULT_FORM_STYLING, ...(f.styling ?? {}) });
        setNotifications({ ...DEFAULT_FORM_NOTIFICATIONS, ...(f.notifications ?? {}) });

        const loadedSteps = res.steps?.length
          ? res.steps
          : [{ step_key: "step-1", title: "Step 1", description: "", sort_order: 0, conditions: {} }];
        setSteps(loadedSteps);
        setActiveStepKey(loadedSteps[0]!.step_key);
        setFields(res.fields ?? []);
        if (res.fields?.[0]) setSelectedFieldKey(res.fields[0].field_key);
      })
      .catch((err) => {
        if (active) setMessage({ text: err instanceof Error ? err.message : "Could not load form.", error: true });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [formId]);

  useEffect(() => {
    let active = true;
    const refresh = () => { void fetchRecaptchaConfig().then(config => {
      if (active) setCaptchaVersion(connectedRecaptchaVersion(config));
    }).catch(() => { if (active) setCaptchaVersion(undefined); }); };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { active = false; window.removeEventListener("focus", refresh); };
  }, [formId]);

  const activeStep = steps.find((s) => s.step_key === activeStepKey) ?? steps[0];
  const stepFields = useMemo(
    () => fields.filter((f) => f.step_key === activeStep?.step_key).sort((a, b) => a.sort_order - b.sort_order),
    [fields, activeStep]
  );
  const selectedField = fields.find((f) => f.field_key === selectedFieldKey) ?? null;

  function addField(item: FormCatalogItem, insertBeforeKey?: string) {
    if (!activeStep) return;
    if (item.type === "recaptcha") {
      if (!captchaVersion || fields.some(field => field.type === "recaptcha")) return;
      const finalStep = steps[steps.length - 1];
      if (!finalStep) return;
      const created = createFieldFromCatalog(item, finalStep.step_key, fields.filter(field => field.step_key === finalStep.step_key).length);
      setFields(prev => [...prev, created]);
      setActiveStepKey(finalStep.step_key);
      setSelectedFieldKey(created.field_key);
      return;
    }
    const created = createFieldFromCatalog(item, activeStep.step_key, stepFields.length);
    const otherFields = fields.filter((f) => f.step_key !== activeStep.step_key);
    const updatedStepFields = [...stepFields];
    if (insertBeforeKey) {
      const idx = updatedStepFields.findIndex((f) => f.field_key === insertBeforeKey);
      if (idx >= 0) updatedStepFields.splice(idx, 0, created);
      else updatedStepFields.push(created);
    } else {
      updatedStepFields.push(created);
    }
    setFields([...otherFields, ...updatedStepFields.map((f, i) => ({ ...f, sort_order: i }))]);
    setSelectedFieldKey(created.field_key);
  }

  function reorderField(sourceKey: string, targetKey: string) {
    if (!activeStep || sourceKey === targetKey) return;
    const otherFields = fields.filter((f) => f.step_key !== activeStep.step_key);
    const list = [...stepFields];
    const fromIdx = list.findIndex((f) => f.field_key === sourceKey);
    const toIdx = list.findIndex((f) => f.field_key === targetKey);
    if (fromIdx < 0 || toIdx < 0) return;
    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved!);
    setFields([...otherFields, ...list.map((f, i) => ({ ...f, sort_order: i }))]);
  }

  function moveFieldByOffset(fieldKey: string, delta: -1 | 1) {
    if (!activeStep) return;
    const list = [...stepFields];
    const idx = list.findIndex((f) => f.field_key === fieldKey);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= list.length) return;
    [list[idx], list[target]] = [list[target]!, list[idx]!];
    const otherFields = fields.filter((f) => f.step_key !== activeStep.step_key);
    setFields([...otherFields, ...list.map((f, i) => ({ ...f, sort_order: i }))]);
  }

  function duplicateField(fl: FormFieldDef) {
    if (fl.type === "recaptcha") return;
    const uid = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const copy: FormFieldDef = {
      ...JSON.parse(JSON.stringify(fl)),
      field_key: `fld_${uid}`,
      name: `${fl.name}_copy`,
      label: `${fl.label} (Copy)`,
      sort_order: stepFields.length,
    };
    setFields((prev) => [...prev, copy]);
    setSelectedFieldKey(copy.field_key);
  }

  function deleteField(fieldKey: string) {
    setFields((prev) => prev.filter((f) => f.field_key !== fieldKey));
    if (selectedFieldKey === fieldKey) setSelectedFieldKey(null);
  }

  function updateSelectedField(patch: Partial<FormFieldDef>) {
    if (!selectedField) return;
    setFields((prev) => prev.map((f) => (f.field_key === selectedField.field_key ? { ...f, ...patch } : f)));
  }

  function addStep() {
    const nextKey = `step-${Date.now().toString(36)}`;
    setSteps((prev) => [
      ...prev,
      { step_key: nextKey, title: `Step ${prev.length + 1}`, description: "", sort_order: prev.length, conditions: {} },
    ]);
    setFields(prev => prev.map(field => field.type === "recaptcha" ? { ...field, step_key: nextKey, sort_order: 0 } : field));
    setActiveStepKey(nextKey);
  }

  function removeStep(stepKey: string) {
    if (steps.length <= 1) return;
    const remaining = steps.filter((s) => s.step_key !== stepKey);
    const fallbackKey = remaining[0]!.step_key;
    setSteps(remaining);
    setFields((prev) => prev.map((f) => f.type === "recaptcha" ? { ...f, step_key: remaining[remaining.length - 1]!.step_key } : f.step_key === stepKey ? { ...f, step_key: fallbackKey } : f));
    if (activeStepKey === stepKey) setActiveStepKey(fallbackKey);
  }

  async function saveForm() {
    if (!name.trim()) {
      setMessage({ text: "Form name is required.", error: true });
      return;
    }
    setSaving(true);
    setMessage(undefined);
    try {
      const res = await adminFetch<{ form: FormFullRecord }>(`/api/admin/forms/${formId}`, {
        method: "PUT",
        body: JSON.stringify({
          name: name.trim(),
          slug: slug.trim() || name.trim(),
          description: description.trim(),
          status,
          settings,
          styling,
          notifications,
          steps: steps.map((s, i) => { const { id, form_id, ...step } = s as typeof s & { id?: number; form_id?: number }; return { ...step, sort_order: i }; }),
          fields: fields.map((f, i) => { const { id, form_id, ...field } = f as typeof f & { id?: number; form_id?: number }; return { ...field, sort_order: i }; }),
        }),
      });
      setSlug(res.form.slug);
      setMessage({ text: "Form saved successfully." });
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not save form.", error: true });
    } finally {
      setSaving(false);
    }
  }

  const filteredCatalog = useMemo(() => {
    const q = fieldSearch.trim().toLowerCase();
    return FORM_FIELD_CATALOG.flatMap((c) => {
      if (c.type === "recaptcha") {
        if (!captchaVersion) return [];
        const item = { ...c, label: "reCAPTCHA " + recaptchaVersionLabels[captchaVersion] };
        return !q || item.label.toLowerCase().includes(q) || c.type.includes(q) ? [item] : [];
      }
      if (!SIMPLE_FIELD_TYPES.has(c.type)) return [];
      return !q || c.label.toLowerCase().includes(q) || c.type.includes(q) ? [c] : [];
    });
  }, [fieldSearch, captchaVersion]);

  if (loading) {
    return (
      <div className="cf-workspace">
        <AdminPageHeader title="Form Builder" actions={<button type="button" className="cf-button" onClick={onBack}>Back to Forms</button>} />
        <section className="cf-panel"><p className="cf-muted">Loading form builder…</p></section>
      </div>
    );
  }

  return (
    <div className="cf-workspace">
      <AdminPageHeader
        title={name || "Form Builder"}
        description={`Form ID: ${formUid} · Public URL: /forms/${slug}`}
        actions={
          <div className="cf-row-actions" style={{ flexWrap: "wrap" }}>
            <button type="button" className="cf-button" onClick={onBack}>
              <AdminOutlineIcon name="arrow-left" size={16} /> All Forms
            </button>
            <button type="button" className="cf-button" onClick={() => setPreviewOpen(true)}>
              <AdminOutlineIcon name="website" size={16} /> Preview
            </button>
            <select className="cf-input" style={{ width: "auto" }} value={status} onChange={(e) => setStatus(e.target.value as "published" | "draft")}>
              <option value="draft">Draft</option>
              <option value="published">Published</option>
            </select>
            <button type="button" className="cf-button cf-button-primary" disabled={saving} onClick={() => void saveForm()}>
              <AdminOutlineIcon name="check" size={16} /> {saving ? "Saving…" : "Save Form"}
            </button>
          </div>
        }
      />

      {message && <AdminFeedback message={message} />}

      <nav className="cf-fb-mode-tabs" aria-label="Form Builder Sections">
        {(
          [
            { id: "builder", label: "Builder" },
            { id: "settings", label: "Form Settings" },
            { id: "submissions", label: "Submissions" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            className={`cf-button cf-button-small ${mode === t.id ? "cf-button-primary" : ""}`}
            onClick={() => setMode(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {mode === "builder" && (
        <div className="cf-fb-grid">
          {/* Field palette */}
          <aside className="cf-panel cf-fb-palette">
            <AdminPanelHeader title="Fields" icon="plus" />
            <div className="cf-panel-body cf-stack" style={{ gap: 14 }}>
              <AdminSearchInput placeholder="Search fields..." value={fieldSearch} onChange={setFieldSearch} />
              {CATEGORY_LABELS.map(({ key, label }) => {
                const list = filteredCatalog.filter((c) => c.category === key);
                if (list.length === 0) return null;
                return (
                  <div key={key} className="cf-fb-cat">
                    <p className="cf-fb-cat-title">{label}</p>
                    <div className="cf-fb-field-chips">
                      {list.map((item) => (
                        <button
                          key={item.type}
                          type="button"
                          className="cf-fb-chip"
                          draggable={item.type !== "recaptcha" || !fields.some(field => field.type === "recaptcha")}
                          disabled={item.type === "recaptcha" && fields.some(field => field.type === "recaptcha")}
                          onDragStart={() => {
                            setDragCatalogItem(item);
                            setDragFieldKey(null);
                          }}
                          onDragEnd={() => setDragCatalogItem(null)}
                          onClick={() => addField(item)}
                        >
                          + {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
              {!captchaVersion && <small className="cf-muted">Connect reCAPTCHA in <Link href="/admin/google-integrations?service=recaptcha">Google Integrations</Link> to add a security field.</small>}
            </div>
          </aside>

          {/* Center Canvas */}
          <main className="cf-panel cf-fb-canvas">
            <div className="cf-panel-body">
            <div className="cf-fb-steps-bar">
              <div className="cf-fb-steps-list">
                {steps.map((st, idx) => (
                  <button
                    key={st.step_key}
                    type="button"
                    className={`cf-button cf-button-small ${activeStep?.step_key === st.step_key ? "cf-button-primary" : ""}`}
                    onClick={() => setActiveStepKey(st.step_key)}
                  >
                    {idx + 1}. {st.title}
                  </button>
                ))}
                <button type="button" className="cf-button cf-button-small" onClick={addStep}>
                  + Add Step
                </button>
              </div>
              {steps.length > 1 && activeStep && (
                <div className="cf-fb-step-meta">
                  <input
                    className="cf-input"
                    value={activeStep.title}
                    placeholder="Step title"
                    onChange={(e) =>
                      setSteps((prev) => prev.map((s) => (s.step_key === activeStep.step_key ? { ...s, title: e.target.value } : s)))
                    }
                  />
                  <button type="button" className="cf-button cf-button-small cf-button-danger" onClick={() => removeStep(activeStep.step_key)}>
                    Remove Step
                  </button>
                </div>
              )}
            </div>

            <div
              className="cf-fb-drop-area"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragCatalogItem && !dropTargetKey) {
                  addField(dragCatalogItem);
                  setDragCatalogItem(null);
                }
              }}
            >
              {stepFields.length === 0 ? (
                <div className="cf-section-state">
                  <strong>Drop or click fields from the left panel</strong>
                  <p>Select any field on the canvas to edit its label, width, or options.</p>
                </div>
              ) : (
                <div className="cf-fb-canvas-grid">
                  {stepFields.map((fl) => {
                    const isSelected = selectedFieldKey === fl.field_key;
                    return (
                      <div
                        key={fl.field_key}
                        className="cf-fb-field-card"
                        style={{ gridColumn: `span ${fl.col_span || 12} / span ${fl.col_span || 12}` }}
                        data-selected={isSelected}
                        data-drop-target={dropTargetKey === fl.field_key}
                        draggable
                        onClick={() => setSelectedFieldKey(fl.field_key)}
                        onDragStart={() => {
                          setDragFieldKey(fl.field_key);
                          setDragCatalogItem(null);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDropTargetKey(fl.field_key);
                        }}
                        onDragLeave={() => setDropTargetKey(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (dragCatalogItem) {
                            addField(dragCatalogItem, fl.field_key);
                            setDragCatalogItem(null);
                          } else if (dragFieldKey) {
                            reorderField(dragFieldKey, fl.field_key);
                            setDragFieldKey(null);
                          }
                          setDropTargetKey(null);
                        }}
                        onDragEnd={() => {
                          setDragFieldKey(null);
                          setDropTargetKey(null);
                        }}
                      >
                        <div className="cf-fb-field-card-head">
                          <span className="cf-fb-field-badge">{fl.type} · {fl.col_span === 6 ? "Half" : "Full"}</span>
                          <div className="cf-fb-field-card-actions" onClick={(e) => e.stopPropagation()}>
                            <button type="button" title="Move up" onClick={() => moveFieldByOffset(fl.field_key, -1)}>↑</button>
                            <button type="button" title="Move down" onClick={() => moveFieldByOffset(fl.field_key, 1)}>↓</button>
                            {fl.type !== "recaptcha" && <button type="button" title="Duplicate" onClick={() => duplicateField(fl)}>Dup</button>}
                            <button type="button" title="Delete" onClick={() => deleteField(fl.field_key)}>×</button>
                          </div>
                        </div>
                        <div className="cf-fb-field-preview">
                          <div className="cf-fb-field-label">
                            {fl.label || fl.type}
                            {fl.required && <span style={{ color: "#dc2626" }}> *</span>}
                          </div>
                          {fl.type === "recaptcha" ? <div className="cf-fb-field-ph">{captchaVersion ? "reCAPTCHA " + recaptchaVersionLabels[captchaVersion] : "reCAPTCHA is disconnected"} · verified at submission</div> : fl.placeholder && <div className="cf-fb-field-ph">{fl.placeholder}</div>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            </div>
          </main>

          {/* Field settings */}
          <aside className="cf-panel cf-fb-inspector">
            <AdminPanelHeader title="Field Settings" icon="settings" />
            <div className="cf-panel-body">
            {!selectedField ? (
              <p className="cf-muted" style={{ margin: 0 }}>Click any field on the canvas to edit its label, placeholder, width, or choices.</p>
            ) : (
              <div className="cf-stack" style={{ gap: 12 }}>
                <div className="cf-field">
                  <label>Field Label</label>
                  <input className="cf-input" value={selectedField.label} onChange={(e) => updateSelectedField({ label: e.target.value })} />
                </div>

                {selectedField.type === "recaptcha" && <p className="cf-muted">Security is required and is verified on the final visible step. The method follows your connected reCAPTCHA settings.</p>}
                {selectedField.type !== "recaptcha" && selectedField.type !== "heading" && selectedField.type !== "divider" && (
                  <div className="cf-field">
                    <label>Placeholder</label>
                    <input className="cf-input" value={selectedField.placeholder} onChange={(e) => updateSelectedField({ placeholder: e.target.value })} />
                  </div>
                )}

                {selectedField.type !== "recaptcha" && (
                <div className="cf-field">
                  <label>Width</label>
                  <select
                    className="cf-input"
                    value={selectedField.col_span === 6 ? 6 : 12}
                    onChange={(e) => updateSelectedField({ col_span: Number(e.target.value) as 12 | 6 })}
                  >
                    <option value={12}>Full Width</option>
                    <option value={6}>Half Width (2 Columns)</option>
                  </select>
                </div>
                )}

                {selectedField.type !== "recaptcha" && selectedField.type !== "heading" && selectedField.type !== "divider" && (
                  <label className="cf-check">
                    <input
                      type="checkbox"
                      className="cf-check-input"
                      checked={selectedField.required}
                      onChange={(e) => updateSelectedField({ required: e.target.checked })}
                    />
                    Required Field
                  </label>
                )}

                {CHOICE_FIELD_TYPES.has(selectedField.type) && (
                  <div className="cf-stack" style={{ gap: 8, paddingTop: 8, borderTop: "1px solid var(--cf-border)" }}>
                    <strong style={{ fontSize: 13 }}>Options</strong>
                    {selectedField.options.map((opt, idx) => (
                      <div key={idx} className="cf-fb-option-row">
                        <input
                          className="cf-input"
                          placeholder="Option label"
                          value={opt.label}
                          onChange={(e) => {
                            const val = e.target.value;
                            const next = selectedField.options.map((o, i) =>
                              i === idx ? { ...o, label: val, value: val.toLowerCase().replace(/[^a-z0-9]+/g, "_") || `opt_${i + 1}` } : o
                            );
                            updateSelectedField({ options: next });
                          }}
                        />
                        <button
                          type="button"
                          className="cf-button cf-button-small cf-button-danger"
                          onClick={() => updateSelectedField({ options: selectedField.options.filter((_, i) => i !== idx) })}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="cf-button cf-button-small"
                      onClick={() =>
                        updateSelectedField({
                          options: [...selectedField.options, { label: `Option ${selectedField.options.length + 1}`, value: `option_${selectedField.options.length + 1}` }],
                        })
                      }
                    >
                      + Add Option
                    </button>
                  </div>
                )}
              </div>
            )}
            </div>
          </aside>
        </div>
      )}

      {mode === "settings" && (
        <section className="cf-panel">
          <AdminPanelHeader title="Form Settings" icon="settings" />
          <div className="cf-panel-body">
          <div className="cf-menu-item-form-grid">
            <div className="cf-field"><label>Form Name</label><input className="cf-input" value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="cf-field"><label>Public URL Slug</label><input className="cf-input" value={slug} onChange={(e) => setSlug(e.target.value)} /></div>
            <div className="cf-field" style={{ gridColumn: "1 / -1" }}><label>Description</label><textarea className="cf-input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></div>
            {slug && <div style={{gridColumn:"1 / -1",minWidth:0}}><ListingSeoPreview key={formId} kind="form" slug={slug} contentId={formId} fields={formSeoFields({name,slug,description})} status={status} collapsed title="Public Form SEO"/></div>}
            <div className="cf-field"><label>Submit Button Text</label><input className="cf-input" value={settings.submit_text} onChange={(e) => setSettings({ ...settings, submit_text: e.target.value })} /></div>
            <div className="cf-field"><label>Success Message</label><input className="cf-input" value={settings.success_message} onChange={(e) => setSettings({ ...settings, success_message: e.target.value })} /></div>
            <div className="cf-field"><label>Redirect URL (Optional)</label><input className="cf-input" placeholder="/thank-you" value={settings.redirect_url} onChange={(e) => setSettings({ ...settings, redirect_url: e.target.value })} /></div>
            <div className="cf-field"><label htmlFor="form-notification-email">Send Submissions To</label><input id="form-notification-email" aria-describedby="form-notification-email-help" className="cf-input" placeholder="admin@example.com" value={notifications.admin_emails} onChange={(e) => setNotifications({
              ...notifications, admin_enabled: Boolean(e.target.value.trim()), admin_emails: e.target.value
            })} /><small id="form-notification-email-help" className="cf-field-hint">Submission emails go to these addresses when email delivery is active. Administrators can enter up to 10 addresses, separated by commas.</small></div>
            <div className="cf-field"><label>Notification subject (optional)</label><input className="cf-input" maxLength={255} placeholder={"New submission: "+name} value={notifications.admin_subject==="New form submission"?"":notifications.admin_subject} onChange={e=>setNotifications({...notifications,admin_subject:e.target.value})}/><small className="cf-field-hint">Blank uses the form name automatically.</small></div>
            <div className="cf-field" style={{gridColumn:"1 / -1"}}><label>Additional notification message (optional)</label><textarea className="cf-input" rows={3} maxLength={2000} value={notifications.admin_message==="A new submission was received."?"":notifications.admin_message} onChange={e=>setNotifications({...notifications,admin_message:e.target.value})}/><small className="cf-field-hint">Submitted fields are included automatically. <Link href="/admin/forms?view=email-template">Edit the shared email template</Link>.</small></div>
            <div className="cf-field">
              <label className="cf-check"><input type="checkbox" className="cf-check-input" checked={notifications.user_delivery_enabled === true}
                disabled={!fields.some((field) => field.type === "email" && field.visible && !field.disabled && !field.readonly) && !notifications.user_delivery_enabled}
                onChange={(e) => {
                  const first = fields.find((field) => field.type === "email" && field.visible && !field.disabled && !field.readonly);
                  setNotifications({ ...notifications, user_delivery_enabled: e.target.checked,
                    user_enabled: e.target.checked || notifications.user_enabled,
                    user_email_field: fields.some((field) => field.type === "email" && field.visible && !field.disabled && !field.readonly && field.name === notifications.user_email_field)
                      ? notifications.user_email_field : first?.name ?? "" });
                }} /> Email a fixed acknowledgement to visitors</label>
              <small className="cf-field-hint">Requires an active sender in Settings → SMTP and a visible email field. Submitted content is never copied into the visitor email.</small>
              {notifications.user_delivery_enabled && <><label htmlFor="form-visitor-email-field">Visitor email field</label>
                <select id="form-visitor-email-field" className="cf-input" value={notifications.user_email_field} onChange={(e) => setNotifications({ ...notifications, user_email_field:e.target.value })}>
                  <option value="">Choose an email field</option>
                  {fields.filter((field) => field.type === "email" && field.visible && !field.disabled && !field.readonly).map((field) => <option key={field.field_key} value={field.name}>{field.label}</option>)}
                </select></>}
            </div>
            <div className="cf-field"><label>Button Color</label><input type="color" className="cf-input" value={styling.buttonBg} onChange={(e) => setStyling({ ...styling, buttonBg: e.target.value })} /></div>
          </div>
          <div className="cf-stack" style={{ marginTop: 14, gap: 8 }}>
            <label className="cf-check"><input type="checkbox" className="cf-check-input" checked={settings.honeypot_enabled} onChange={(e) => setSettings({ ...settings, honeypot_enabled: e.target.checked })} /> Enable Spam Protection (Honeypot)</label>
          </div>
          </div>
        </section>
      )}

      {mode === "submissions" && <FormSubmissionsPanel fixedFormId={formId} />}

      {previewOpen && (
        <div className="cf-menu-modal-backdrop" role="dialog" aria-modal="true" aria-label="Form Live Preview">
          <div className="cf-menu-modal" style={{ maxWidth: 920 }}>
            <header className="cf-menu-modal-header">
              <div>
                <h2>Live Preview: {name}</h2>
                <p>Interactive preview for {previewViewport} viewport.</p>
              </div>
              <div className="cf-row-actions">
                {(["desktop", "tablet", "mobile"] as const).map((vp) => (
                  <button
                    key={vp}
                    type="button"
                    className={`cf-button cf-button-small ${previewViewport === vp ? "cf-button-primary" : ""}`}
                    onClick={() => setPreviewViewport(vp)}
                  >
                    {vp.charAt(0).toUpperCase() + vp.slice(1)}
                  </button>
                ))}
                <button type="button" className="cf-button cf-button-small" onClick={() => setPreviewOpen(false)}>Close</button>
              </div>
            </header>
            <div className="cf-menu-modal-body">
              <div style={{ width: previewViewport === "desktop" ? "100%" : previewViewport === "tablet" ? 700 : 360, margin: "0 auto" }}>
                <FormRenderer
                  slug={slug}
                  name={name}
                  description={description}
                  steps={steps}
                  fields={fields}
                  settings={settings}
                  styling={styling}
                  previewOnly
                  previewRecaptchaVersion={captchaVersion}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
