"use client";
import { useState } from "react";
import { AdminMonacoEditor } from "@/components/admin/AdminMonacoEditor";
import { customSchemaProblem, pageSchemaTypes, postSchemaTypes } from "@/backend/src/seo-schema";
import { additionalSchemaInput, type AdditionalSchema, type SeoEditorOptions } from "@/backend/src/seo-editor-options";
import type { FaqItem } from "@/lib/types";

export function ContentSchemaFields({ kind, mode, custom, onMode, onCustom, preview, advanced = true, options, onOptions }: {
  kind: "page" | "post"; mode: string; custom: string; onMode: (x: string) => void;
  onCustom: (x: string) => void; preview: () => { entries: Record<string, unknown>[]; warnings?: string[] };
  advanced?: boolean;
  options?: SeoEditorOptions;
  onOptions?: (patch: Partial<SeoEditorOptions>) => void;
}) {
  const [showPreview, setShowPreview] = useState(false);
  const result = showPreview ? preview() : undefined;
  const problem = advanced ? customSchemaProblem(custom, kind) : undefined;
  const id = kind + "-schema-mode";
  return <div className="cf-form-stack">
    <div className="cf-field">
      <label htmlFor={id}>Schema type</label>
      <select id={id} className="cf-input" value={mode} onChange={e => onMode(e.target.value)}>
        {(kind === "post" ? postSchemaTypes : pageSchemaTypes).map(value => <option key={value} value={value}>{value === "Automatic" ? "Automatic (recommended)" : value === "Disabled" ? "Disabled for this content" : value}</option>)}
      </select>
      <span className="cf-field-hint">{kind === "post" ? "Automatic follows the default in SEO → Schema Manager. A specific type overrides that default for this post." : "Automatic chooses WebPage, AboutPage, or ContactPage based on the page address."} Drafts do not publish markup.</span>
      {mode === "Disabled" && <span className="cf-field-hint">This content&apos;s schema is off. The shared website and organization schema stays active.</span>}
    </div>
    {advanced && options && onOptions && mode !== "Disabled" && <SchemaTemplates options={options} onOptions={onOptions} />}
    {advanced && <details>
      <summary>Advanced: add custom JSON-LD</summary>
      <p className="cf-field-hint">Leave this empty for automatic schema. Add only a separate entity that appears on this page. Use the editor controls for FAQs, breadcrumbs and the main schema type.</p>
      <AdminMonacoEditor id={kind + "-custom-schema"} label="Custom JSON-LD (optional)" language="json" rows={5} value={custom} onChange={onCustom} />
      {problem && <p className="cf-field-hint" role="alert">{problem}</p>}
    </details>}
    <div><button type="button" className="cf-button cf-button-small" aria-expanded={showPreview} onClick={() => setShowPreview(x => !x)}>{showPreview ? "Hide schema preview" : "Preview schema"}</button></div>
    {result && <div className="cf-field">
      <span className="cf-field-hint">Editor preview, not live verification. It refreshes as you edit. Use SEO → SEO Analyzer to inspect the published URL.</span>
      {result.warnings?.map(warning => <p role="status" key={warning}>{warning}</p>)}
      <pre className="cf-input" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 260, overflowY: "auto" }}>{result.entries.length ? JSON.stringify(result.entries, null, 2) : "No content-specific markup to preview."}</pre>
    </div>}
  </div>;
}

function SchemaTemplates({ options, onOptions }: { options: SeoEditorOptions; onOptions: (patch: Partial<SeoEditorOptions>) => void }) {
  const [search, setSearch] = useState("");
  const schemas = options.schemas ?? [];
  const types = ["Service", "Product"] as const;
  function update(index: number, schema: AdditionalSchema) {
    onOptions({ schemas: schemas.map((item, itemIndex) => itemIndex === index ? schema : item) });
  }
  return <details className="cf-flat-section">
    <summary><strong>Schema Generator</strong></summary>
    <div className="cf-form-stack mt-2">
      <p className="cf-field-hint">Add a template when it describes an entity visibly covered on this page.</p>
      <label className="cf-field">Search Schema Types<input className="cf-input" type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <div className="cf-actions">{types.filter(type => type.toLowerCase().includes(search.trim().toLowerCase())).map(type => <button key={type}
        type="button" className="cf-button cf-button-small" disabled={schemas.some(item => item.type === type)}
        onClick={() => onOptions({ schemas: [...schemas, type === "Service" ? { type, name: "", description: "", provider: "" } : { type, name: "", description: "", image: "", brand: "" }] })}>Add {type}</button>)}</div>
      {schemas.length > 0 && <label className="cf-field">Primary Schema<select className="cf-input" value={options.primarySchema ?? ""} onChange={event => {
        const type = event.target.value;
        onOptions({ primarySchema: type === "Service" || type === "Product" ? type : null });
      }}><option value="">Content type selected above</option>{schemas.map(item => <option key={item.type}>{item.type}</option>)}</select></label>}
      {schemas.map((schema, index) => {
        const validation = additionalSchemaInput.safeParse(schema);
        return <div className="cf-faq-entry" key={schema.type}>
          <strong>{schema.type}</strong>
          <label className="cf-field">Name<input className="cf-input" value={schema.name} maxLength={160} onChange={event => update(index, { ...schema, name: event.target.value })} /></label>
          <label className="cf-field">Description<textarea className="cf-input" rows={2} value={schema.description} maxLength={500} onChange={event => update(index, { ...schema, description: event.target.value })} /></label>
          {schema.type === "Service" ? <label className="cf-field">Provider<input className="cf-input" value={schema.provider} maxLength={160} onChange={event => update(index, { ...schema, provider: event.target.value })} /></label> : <>
            <label className="cf-field">Brand<input className="cf-input" value={schema.brand} maxLength={160} onChange={event => update(index, { ...schema, brand: event.target.value })} /></label>
            <label className="cf-field">Product Image URL<input className="cf-input" inputMode="url" value={schema.image} maxLength={500} onChange={event => update(index, { ...schema, image: event.target.value })} /></label>
          </>}
          {!validation.success && <p className="cf-field-hint">Complete {validation.error.issues.map(issue => issue.path.join(" ")).join(", ")} before saving.</p>}
          <div><button type="button" className="cf-button cf-button-small cf-button-danger" onClick={() => onOptions({
            schemas: schemas.filter(item => item.type !== schema.type),
            primarySchema: options.primarySchema === schema.type ? null : options.primarySchema,
          })}>Remove {schema.type}</button></div>
        </div>;
      })}
    </div>
  </details>;
}

export function ContentFaqFields({ prefix, value, onChange }: { prefix: string; value: FaqItem[]; onChange: (entries: FaqItem[]) => void }) {
  function update(index: number, patch: Partial<FaqItem>) {
    onChange(value.map((entry, i) => i === index ? { ...entry, ...patch } : entry));
  }
  function move(index: number, offset: number) {
    const dest = index + offset;
    if (dest < 0 || dest >= value.length) return;
    const copy = value.slice();
    [copy[index], copy[dest]] = [copy[dest]!, copy[index]!];
    onChange(copy);
  }
  return <div className="cf-editor-faqs">
    <p className="cf-field-hint">Only visible FAQs appear on the website and in FAQ schema, in the order below. Hiding a question keeps it saved. FAQ schema does not guarantee a Google rich result.</p>
    {value.map((faq, i) => <div key={i} className="cf-faq-entry">
      <label className="cf-field"><span>Question {i + 1}</span><input className="cf-input" id={prefix + "-q-" + i} maxLength={300} value={faq.question} onChange={e => update(i, { question: e.target.value })} /></label>
      <label className="cf-field"><span>Answer {i + 1}</span><textarea className="cf-input" id={prefix + "-a-" + i} maxLength={2000} rows={2} value={faq.answer} onChange={e => update(i, { answer: e.target.value })} /></label>
      <div className="cf-editor-faq-controls">
        <label className="cf-check"><input className="cf-check-input" type="checkbox" checked={faq.visible !== false} onChange={e => update(i, { visible: e.target.checked })} /> Visible on the website</label>
        <div className="cf-actions">
          <button type="button" className="cf-button cf-button-small" disabled={i === 0} onClick={() => move(i, -1)}>Move up</button>
          <button type="button" className="cf-button cf-button-small" disabled={i === value.length - 1} onClick={() => move(i, 1)}>Move down</button>
          <button type="button" className="cf-button cf-button-small cf-button-danger" onClick={() => onChange(value.filter((_, j) => i !== j))}>Remove FAQ</button>
        </div>
      </div>
    </div>)}
    <div><button type="button" className="cf-button cf-button-small" disabled={value.length >= 40} onClick={() => onChange([...value, { question: "", answer: "", visible: true }])}>Add FAQ</button></div>
  </div>;
}
