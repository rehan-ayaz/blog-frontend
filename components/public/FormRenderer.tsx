"use client";

import { fetchRecaptchaConfig, requestRecaptchaToken } from "./recaptcha";
import { InlineRecaptcha } from "./InlineRecaptcha";
import { recaptchaVersionLabels, type RecaptchaSiteConfig, type RecaptchaVersion } from "@/backend/src/google/recaptcha-contracts";
import { uploadFormAttachment } from "@/lib/uploads";
import { sanitizeRichContent } from "@/lib/sanitize-content";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  DEFAULT_FORM_SETTINGS,
  DEFAULT_FORM_STYLING,
  isFieldConditionallyRequired,
  isFieldVisible,
  isStepVisible,
  LAYOUT_FIELD_TYPES,
  validateFieldValue,
  type FormFieldDef,
  type FormSettingsDef,
  type FormStepDef,
  type FormStylingDef,
} from "@/lib/forms";

interface UploadedFileMeta {
  field_name: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  file_url: string;
  upload_ticket?: string;
}

function SignaturePad({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled?: boolean;
  onChange: (dataUrl: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  function getPos(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  return (
    <div className="cf-sig-wrap">
      <canvas
        ref={canvasRef}
        width={420}
        height={130}
        className="cf-sig-canvas"
        style={{
          border: "1px solid #d6dcec",
          borderRadius: 8,
          background: "#fff",
          touchAction: "none",
          width: "100%",
          maxWidth: 420,
          height: 130,
          cursor: disabled ? "not-allowed" : "crosshair",
        }}
        onPointerDown={(e) => {
          if (disabled) return;
          drawing.current = true;
          const ctx = e.currentTarget.getContext("2d");
          if (!ctx) return;
          const p = getPos(e);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineWidth = 2;
          ctx.lineCap = "round";
          ctx.strokeStyle = "#141831";
        }}
        onPointerMove={(e) => {
          if (!drawing.current || disabled) return;
          const ctx = e.currentTarget.getContext("2d");
          if (!ctx) return;
          const p = getPos(e);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
        }}
        onPointerUp={(e) => {
          if (!drawing.current) return;
          drawing.current = false;
          onChange(e.currentTarget.toDataURL("image/png"));
        }}
      />
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 6 }}>
        <button
          type="button"
          className="cf-button cf-button-small"
          disabled={disabled}
          onClick={() => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            const ctx = canvas.getContext("2d");
            ctx?.clearRect(0, 0, canvas.width, canvas.height);
            onChange("");
          }}
        >
          Clear Signature
        </button>
        {value && <span style={{ fontSize: 12, color: "var(--cf-site-success, #15803d)" }}>Signed</span>}
      </div>
    </div>
  );
}

export function FormRenderer({
  slug,
  name,
  description,
  steps,
  fields,
  settings: rawSettings,
  styling: rawStyling,
  previewOnly = false,
  previewRecaptchaVersion,
}: {
  slug: string;
  name: string;
  description?: string;
  steps: FormStepDef[];
  fields: FormFieldDef[];
  settings?: Partial<FormSettingsDef>;
  styling?: Partial<FormStylingDef>;
  previewOnly?: boolean;
  previewRecaptchaVersion?: RecaptchaVersion;
}) {
  const settings = { ...DEFAULT_FORM_SETTINGS, ...(rawSettings ?? {}) };
  const styling = { ...DEFAULT_FORM_STYLING, ...(rawStyling ?? {}) };

  const initialValues = useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const f of fields) {
      if (f.type === "recaptcha" || f.type === "password") continue;
      if (f.default_value) out[f.name] = f.default_value;
      else if (f.options?.some((o) => o.is_default)) {
        const defs = f.options.filter((o) => o.is_default).map((o) => o.value);
        out[f.name] = f.type === "multiselect" || f.type === "checkbox" ? defs : defs[0];
      } else if (f.type === "multiselect" || f.type === "checkbox") {
        out[f.name] = [];
      } else if (f.type === "toggle" || f.type === "consent") {
        out[f.name] = false;
      } else {
        out[f.name] = "";
      }
    }
    return out;
  }, [fields]);

  const [values, setValues] = useState<Record<string, unknown>>(initialValues);
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFileMeta[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [stepIdx, setStepIdx] = useState(0);
  const [honeypot, setHoneypot] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [uploadingField, setUploadingField] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState("");
  const [submittedMsg, setSubmittedMsg] = useState("");
  const securityField = fields.find(field => field.type === "recaptcha");
  const hasSecurityField = Boolean(securityField);
  const [recaptchaConfig, setRecaptchaConfig] = useState<RecaptchaSiteConfig | undefined>(undefined);
  const [inlineToken, setInlineToken] = useState("");
  const [captchaAttempt, setCaptchaAttempt] = useState(0);

  useEffect(() => {
    if (previewOnly || !hasSecurityField) return;
    let active = true;
    void fetchRecaptchaConfig().then(config => { if (active) setRecaptchaConfig(config); })
      .catch(() => { if (active) setRecaptchaConfig(null); });
    return () => { active = false; };
  }, [previewOnly, hasSecurityField, slug]);

  const fieldsByKey = useMemo(() => new Map(fields.map((f) => [f.field_key, f])), [fields]);

  useEffect(() => {
    if (previewOnly || !settings.save_partial) return;
    try {
      const saved = localStorage.getItem(`cf_form_partial_${slug}`);
      if (saved) {
        const parsed=JSON.parse(saved) as Record<string,unknown>;
        const allowed=Object.fromEntries(fields.filter(f=>!["file","multifile","image","signature","password","hidden","recaptcha"].includes(f.type)).filter(f=>Object.hasOwn(parsed,f.name)).map(f=>[f.name,parsed[f.name]]));
        setValues((prev) => ({ ...prev, ...allowed }));
      }
    } catch {
      // Partial form recovery is optional.
    }
  }, [previewOnly, settings.save_partial, slug, fields]);

  function updateValue(fieldName: string, nextVal: unknown) {
    setValues((prev) => {
      const updated = { ...prev, [fieldName]: nextVal };
      if (!previewOnly && settings.save_partial) {
        try {
          localStorage.setItem(`cf_form_partial_${slug}`, JSON.stringify(Object.fromEntries(Object.entries(updated).filter(([name])=>!fields.some(f=>f.name===name&&["file","multifile","image","signature","password","hidden","recaptcha"].includes(f.type))))));
        } catch {
          // Keep the current form values if storage is unavailable.
        }
      }
      return updated;
    });
    setErrors((prev) => {
      if (!prev[fieldName]) return prev;
      const copy = { ...prev };
      delete copy[fieldName];
      return copy;
    });
  }

  const visibleSteps = useMemo(() => {
    const list = steps.filter((s) => isStepVisible(s, values, fieldsByKey));
    return list.length > 0 ? list : steps;
  }, [steps, values, fieldsByKey]);

  const safeStepIdx = Math.min(stepIdx, Math.max(0, visibleSteps.length - 1));
  const activeStep = visibleSteps[safeStepIdx];
  const lastVisibleStep = visibleSteps[visibleSteps.length - 1]?.step_key;
  const stepFields = useMemo(() => {
    const items = fields.filter(f => f.type !== "recaptcha" && f.step_key === activeStep?.step_key);
    // Always verify on the final visible step so a hidden/conditional step cannot hide protection.
    if (securityField && activeStep?.step_key === lastVisibleStep) items.push(securityField);
    return items.sort((a, b) => a.sort_order - b.sort_order);
  }, [fields, activeStep, lastVisibleStep, securityField]);

  function validateStepFields(targetFields: FormFieldDef[]): boolean {
    const nextErrors: Record<string, string> = {};
    for (const fl of targetFields) {
      const err = validateFieldValue(fl, values[fl.name], values, fieldsByKey);
      if (err) nextErrors[fl.name] = err;
    }
    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  }

  async function handleFileSelect(field: FormFieldDef, fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    if (previewOnly) {
      updateValue(field.name, Array.from(fileList).map((f) => f.name).join(", "));
      return;
    }

    const maxMb = field.validation?.max_file_size_mb ?? 5;
    if(fileList.length>(field.type==="multifile"?5:1)){setErrors(prev=>({...prev,[field.name]:"Choose up to five allowed files."}));return;}
    setUploadingField(field.name);
    setSubmitError("");
    try {
      const uploadedNames: string[] = [];
      const newMetas: UploadedFileMeta[] = [];
      for (const file of Array.from(fileList)) {
        if (file.size > maxMb * 1024 * 1024) {
          throw new Error(`${file.name} exceeds ${maxMb} MB limit.`);
        }
        const body = await uploadFormAttachment(file, "", slug, field.name, maxMb);
        uploadedNames.push(body.file_url);
        newMetas.push(body);
      }
      setUploadedFiles((prev) => [...prev.filter((p) => p.field_name !== field.name), ...newMetas]);
      updateValue(field.name, field.type === "multifile" ? uploadedNames : uploadedNames[0]);
    } catch (err) {
      setErrors((prev) => ({
        ...prev,
        [field.name]: err instanceof Error ? err.message : "File upload failed.",
      }));
    } finally {
      setUploadingField(null);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (safeStepIdx < visibleSteps.length - 1 || !validateStepFields(stepFields)) return;

    if (previewOnly) {
      setSubmittedMsg(settings.success_message);
      return;
    }

    if (hasSecurityField && !recaptchaConfig?.available) {
      setSubmitError("Security verification is temporarily unavailable. Reload the page and try again.");
      return;
    }
    if (hasSecurityField && recaptchaConfig?.version === "v2_checkbox" && !inlineToken) {
      setSubmitError("Complete the reCAPTCHA checkbox before submitting.");
      return;
    }
    setSubmitting(true);
    setSubmitError("");
    try {
      // The visible checkbox provides its own short-lived, single-use token.
      const recaptchaToken = hasSecurityField
        ? recaptchaConfig?.version === "v2_checkbox" ? inlineToken : await requestRecaptchaToken("", "contact", true)
        : slug === "contact-inquiry" || settings.captcha_enabled ? await requestRecaptchaToken("", "contact") : undefined;
      const res = await fetch(`/api/forms/${encodeURIComponent(slug)}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          data: Object.fromEntries(Object.entries(values).filter(([name]) => !fields.some(field => field.type === "recaptcha" && field.name === name))),
          files: uploadedFiles,
          honeypot: settings.honeypot_enabled ? honeypot : undefined,
          recaptchaToken,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        if (body.fieldErrors) setErrors(body.fieldErrors);
        throw new Error(body.error || "Submission failed.");
      }

      if (settings.save_partial) {
        try {
          localStorage.removeItem(`cf_form_partial_${slug}`);
        } catch {
          // Submission succeeded even if draft cleanup failed.
        }
      }

      if (body.redirectUrl && /^(https?:\/\/|\/(?!\/))/i.test(body.redirectUrl) && !/[\u0000-\u001f\\]/.test(body.redirectUrl)) {
        window.location.href = body.redirectUrl;
        return;
      }
      setSubmittedMsg(body.successMessage || settings.success_message);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Could not submit form.");
    } finally {
      setSubmitting(false);
      if (hasSecurityField && recaptchaConfig?.version === "v2_checkbox") {
        setInlineToken("");
        setCaptchaAttempt(attempt => attempt + 1);
      }
    }
  }

  const inputStyle: React.CSSProperties = {
    height: styling.inputHeight || "40px",
    borderWidth: styling.inputBorderWidth || "1px",
    borderStyle: "solid",
    borderRadius: styling.inputBorderRadius || "8px",
    padding: "8px 12px",
    width: "100%",
    fontSize: styling.fontSize || "14px",
  };

  const buttonPad = styling.buttonSize === "sm" ? "7px 14px" : styling.buttonSize === "lg" ? "13px 26px" : "10px 20px";
  const panelClass = previewOnly ? undefined : "cf-public-form-panel";
  const actionColor = styling.buttonBg === DEFAULT_FORM_STYLING.buttonBg && !previewOnly
    ? "var(--cf-public-form-action, var(--cf-site-primary, #2d2be8))"
    : `var(--cf-public-form-action, ${styling.buttonBg || "#2d2be8"})`;
  const actionText = styling.buttonBg === DEFAULT_FORM_STYLING.buttonBg && styling.buttonTextColor === DEFAULT_FORM_STYLING.buttonTextColor && !previewOnly
    ? "var(--cf-public-form-on-action, var(--cf-site-on-primary, #fff))"
    : `var(--cf-public-form-on-action, ${styling.buttonTextColor || "#fff"})`;
  const mutedText = "var(--cf-public-form-muted, var(--cf-site-text, #646b82))";
  const background = styling.backgroundColor?.trim();
  const panelStyle: React.CSSProperties = {
    maxWidth: styling.formWidth || "100%",
    margin: "0 auto",
    padding: styling.padding || "24px",
    borderRadius: styling.borderRadius || "10px",
    backgroundColor: previewOnly || (background && !/^(?:#fff(?:fff)?|white)$/i.test(background))
      ? background || DEFAULT_FORM_STYLING.backgroundColor
      : undefined,
    border: previewOnly ? `${styling.borderWidth || "1px"} solid ${styling.borderColor || "#e2e6f3"}` : undefined,
  };

  if (submittedMsg) {
    return (
      <div className={panelClass} style={panelStyle}>
        <div style={{ padding: "16px", borderRadius: 8, background: "color-mix(in srgb, var(--cf-site-success, #15803d) 12%, var(--cf-site-surface, #fff))", color: "var(--cf-site-heading, #14532d)", border: "1px solid var(--cf-site-success, #bbf7d0)" }}>
          <strong>{submittedMsg}</strong>
        </div>
        {previewOnly && (
          <button
            type="button"
            className="cf-button cf-button-small"
            style={{ marginTop: 12 }}
            onClick={() => {
              setSubmittedMsg("");
              setValues(initialValues);
              setStepIdx(0);
            }}
          >
            Reset Preview
          </button>
        )}
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className={panelClass}
      style={{
        ...panelStyle,
        fontSize: styling.fontSize || "14px",
        fontWeight: styling.fontWeight || "400",
      }}
    >
      {name && <h3 style={{ margin: "0 0 6px" }}>{name}</h3>}
      {description && <p style={{ margin: "0 0 18px", color: mutedText, fontSize: "0.9em" }}>{description}</p>}

      {visibleSteps.length > 1 && (
        <div style={{ marginBottom: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 6, color: mutedText }}>
            <span>Step {safeStepIdx + 1} of {visibleSteps.length}: <strong>{activeStep?.title}</strong></span>
            <span>{Math.round(((safeStepIdx + 1) / visibleSteps.length) * 100)}%</span>
          </div>
          <div style={{ height: 6, borderRadius: 999, background: "var(--cf-divider, #e5e7eb)", overflow: "hidden" }}>
            <div
              style={{
                width: `${((safeStepIdx + 1) / visibleSteps.length) * 100}%`,
                height: "100%",
                background: actionColor,
                transition: "width 200ms ease",
              }}
            />
          </div>
          {activeStep?.description && <p style={{ margin: "8px 0 0", fontSize: 13, color: mutedText }}>{activeStep.description}</p>}
        </div>
      )}

      {settings.honeypot_enabled && (
        <div aria-hidden="true" style={{ position: "absolute", left: "-9999px", width: 1, height: 1, overflow: "hidden" }}>
          <label>Leave empty</label>
          <input type="text" tabIndex={-1} autoComplete="off" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} />
        </div>
      )}

      {submitError && (
        <div role="alert" style={{ padding: "10px 14px", marginBottom: 14, borderRadius: 8, background: "color-mix(in srgb, var(--cf-site-danger, #dc2626) 12%, var(--cf-site-surface, #fff))", color: "var(--cf-site-heading, #991b1b)", border: "1px solid var(--cf-site-danger, #fecaca)", fontSize: 13 }}>
          {submitError}
        </div>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
          gap: styling.fieldSpacing || "16px",
        }}
      >
        {stepFields.map((field) => {
          if (field.type === "recaptcha") {
            if (previewOnly) return <div key={field.field_key} style={{ gridColumn: "1 / -1" }} className="cf-muted">
              <strong>{field.label || "Security verification"}</strong>
              <div>{previewRecaptchaVersion ? "reCAPTCHA " + recaptchaVersionLabels[previewRecaptchaVersion] : "Connect reCAPTCHA in Settings"}</div>
              {previewRecaptchaVersion === "v2_checkbox" ? <div style={{ border: "1px solid #d6dcec", padding: 12, maxWidth: 300 }}><span aria-hidden="true">□</span> I&apos;m not a robot (preview)</div> : <small>Verification runs at submit time; preview does not send a challenge.</small>}
            </div>;
            if (recaptchaConfig === undefined) return <p key={field.field_key} style={{ gridColumn: "1 / -1" }} role="status">Loading security verification…</p>;
            if (!recaptchaConfig?.available) return <p key={field.field_key} style={{ gridColumn: "1 / -1" }} role="alert">Security verification is temporarily unavailable.</p>;
            if (recaptchaConfig.version !== "v2_checkbox") return null;
            return <div key={field.field_key} style={{ gridColumn: "1 / -1" }}>
              <div style={{ marginBottom: 6, fontWeight: 600 }}>{field.label || "Security verification"}</div>
              <InlineRecaptcha key={captchaAttempt} siteKey={recaptchaConfig.siteKey} onToken={setInlineToken} />
            </div>;
          }
          if (field.type === "password" || !isFieldVisible(field, values, fieldsByKey)) return null;
          if (field.type === "hidden") {
            return <input key={field.field_key} type="hidden" name={field.name} value={String(values[field.name] ?? "")} />;
          }

          const colSpan = field.col_span || 12;
          const isReq = isFieldConditionallyRequired(field, values, fieldsByKey);
          const err = errors[field.name];
          const val = values[field.name];
          const grouped = ["radio", "yesno", "checkbox", "rating", "signature"].includes(field.type);
          const labelId = `fld-label-${field.field_key}`;
          const descriptionId = `fld-desc-${field.field_key}`;
          const helpId = `fld-help-${field.field_key}`;
          const errorId = `fld-error-${field.field_key}`;
          const describedBy = [
            field.description && !LAYOUT_FIELD_TYPES.has(field.type) ? descriptionId : "",
            field.help_text ? helpId : "",
            err ? errorId : ""
          ].filter(Boolean).join(" ") || undefined;
          const inputAccessibility = {
            "aria-describedby": describedBy,
            "aria-invalid": err ? true : undefined,
            "aria-required": isReq || undefined,
            "aria-label": field.label?.trim() ? undefined : field.placeholder || field.name
          };

          if (field.type === "divider") {
            return <hr key={field.field_key} style={{ gridColumn: `span ${colSpan} / span ${colSpan}`, width: "100%", borderColor: styling.borderColor || "#e2e6f3", margin: "4px 0" }} />;
          }
          if (field.type === "heading") {
            return (
              <div key={field.field_key} style={{ gridColumn: `span ${colSpan} / span ${colSpan}`, textAlign: field.alignment }}>
                <h4 style={{ margin: "4px 0 2px" }}>{field.label}</h4>
                {field.description && <p style={{ margin: 0, fontSize: 13, color: mutedText }}>{field.description}</p>}
              </div>
            );
          }
          if (field.type === "paragraph") {
            return (
              <p key={field.field_key} style={{ gridColumn: `span ${colSpan} / span ${colSpan}`, margin: 0, color: "var(--cf-public-form-muted, #4b5563)", textAlign: field.alignment }}>
                {field.description || field.label}
              </p>
            );
          }
          if (field.type === "html") {
            return (
              <div
                key={field.field_key}
                style={{ gridColumn: `span ${colSpan} / span ${colSpan}` }}
                dangerouslySetInnerHTML={{ __html: sanitizeRichContent(field.html_content) }}
              />
            );
          }
          if (field.type === "pagebreak") {
            return null;
          }

          const customInputStyle: React.CSSProperties = {
            ...inputStyle,
            ...(field.style?.input_height ? { height: field.style.input_height } : {}),
            backgroundColor: `var(--cf-public-field-bg, ${field.style?.bg_color || styling.inputBgColor || "#ffffff"})`,
            color: `var(--cf-public-field-text, ${field.style?.text_color || styling.inputTextColor || "#141831"})`,
            borderColor: err ? "var(--cf-site-danger, #dc2626)" :
              `var(--cf-public-field-border, ${field.style?.border_color || styling.inputBorderColor || "#d6dcec"})`,
            ...(field.style?.border_radius ? { borderRadius: field.style.border_radius } : {}),
          };

          return (
            <div
              key={field.field_key}
              className={field.css_class || undefined}
              style={{
                gridColumn: `span ${colSpan} / span ${colSpan}`,
                display: styling.labelPosition === "left" ? "grid" : "flex",
                gridTemplateColumns: styling.labelPosition === "left" ? "160px minmax(0, 1fr)" : undefined,
                flexDirection: styling.labelPosition === "left" ? undefined : "column",
                gap: 6,
                textAlign: field.alignment,
              }}
            >
              {field.type !== "consent" && field.type !== "toggle" && (
                grouped ? (
                  <span id={labelId} style={{ fontWeight: 600, fontSize: "0.92em" }}>
                    {field.label || field.placeholder || field.name}
                    {isReq && <span aria-hidden="true" style={{ color: "var(--cf-site-danger, #dc2626)", marginLeft: 3 }}>*</span>}
                  </span>
                ) : (
                  <label id={labelId} htmlFor={`fld-${field.field_key}`} style={{ fontWeight: 600, fontSize: "0.92em" }}>
                    {field.label}
                    {isReq && <span aria-hidden="true" style={{ color: "var(--cf-site-danger, #dc2626)", marginLeft: 3 }}>*</span>}
                  </label>
                )
              )}

              <div
                role={grouped ? (field.type === "radio" || field.type === "yesno" ? "radiogroup" : "group") : undefined}
                aria-labelledby={grouped ? labelId : undefined}
                aria-describedby={grouped ? describedBy : undefined}
                aria-invalid={grouped && err ? true : undefined}
                aria-required={grouped && (field.type === "radio" || field.type === "yesno") ? isReq || undefined : undefined}
              >
                {field.type === "textarea" || field.type === "address" ? (
                  <textarea
                    id={`fld-${field.field_key}`}
                    {...inputAccessibility}
                    rows={field.type === "address" ? 2 : 4}
                    style={{ ...customInputStyle, height: "auto" }}
                    placeholder={field.placeholder}
                    disabled={field.disabled}
                    readOnly={field.readonly}
                    value={String(val ?? "")}
                    onChange={(e) => updateValue(field.name, e.target.value)}
                  />
                ) : field.type === "select" || field.type === "country" ? (
                  <select
                    id={`fld-${field.field_key}`}
                    {...inputAccessibility}
                    style={customInputStyle}
                    disabled={field.disabled}
                    value={String(val ?? "")}
                    onChange={(e) => updateValue(field.name, e.target.value)}
                  >
                    <option value="">{field.placeholder || "Select..."}</option>
                    {(field.type === "country" && (!field.options || field.options.length === 0)
                      ? ["United States", "United Kingdom", "Canada", "Australia", "Pakistan", "India", "Germany", "UAE"].map((c) => ({ label: c, value: c }))
                      : field.options
                    ).map((opt, idx) => (
                      <option key={idx} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                ) : field.type === "multiselect" ? (
                  <select
                    id={`fld-${field.field_key}`}
                    {...inputAccessibility}
                    multiple
                    style={{ ...customInputStyle, height: "auto", minHeight: 90 }}
                    disabled={field.disabled}
                    value={Array.isArray(val) ? val.map(String) : []}
                    onChange={(e) => updateValue(field.name, Array.from(e.target.selectedOptions).map((o) => o.value))}
                  >
                    {field.options.map((opt, idx) => (
                      <option key={idx} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                ) : field.type === "radio" || field.type === "yesno" ? (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 14 }}>
                    {(field.type === "yesno"
                      ? [{ label: "Yes", value: "yes" }, { label: "No", value: "no" }]
                      : field.options
                    ).map((opt, idx) => (
                      <label key={idx} style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                        <input
                          type="radio"
                          name={field.name}
                          value={opt.value}
                          disabled={field.disabled}
                          checked={String(val ?? "") === opt.value}
                          onChange={() => updateValue(field.name, opt.value)}
                        />
                        <span>{opt.label}</span>
                      </label>
                    ))}
                  </div>
                ) : field.type === "checkbox" ? (
                  <div style={{ display: "grid", gap: 6 }}>
                    {field.options.map((opt, idx) => {
                      const arr = Array.isArray(val) ? val.map(String) : [];
                      const checked = arr.includes(opt.value);
                      return (
                        <label key={idx} style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            disabled={field.disabled}
                            checked={checked}
                            onChange={(e) => {
                              const next = e.target.checked ? [...arr, opt.value] : arr.filter((x) => x !== opt.value);
                              updateValue(field.name, next);
                            }}
                          />
                          <span>{opt.label}</span>
                        </label>
                      );
                    })}
                  </div>
                ) : field.type === "toggle" || field.type === "consent" ? (
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer", fontWeight: 500 }}>
                    <input
                      id={`fld-${field.field_key}`}
                      {...inputAccessibility}
                      type="checkbox"
                      disabled={field.disabled}
                      checked={Boolean(val)}
                      onChange={(e) => updateValue(field.name, e.target.checked)}
                    />
                    <span>
                      {field.label}
                      {isReq && <span style={{ color: "var(--cf-site-danger, #dc2626)", marginLeft: 3 }}>*</span>}
                    </span>
                  </label>
                ) : field.type === "file" || field.type === "multifile" || field.type === "image" ? (
                  <div>
                    <input
                      id={`fld-${field.field_key}`}
                      {...inputAccessibility}
                      type="file"
                      multiple={field.type === "multifile"}
                      accept={field.type === "image" ? "image/*" : field.validation?.file_types || undefined}
                      disabled={field.disabled || uploadingField === field.name}
                      style={{ ...customInputStyle, height: "auto", padding: "7px 10px" }}
                      onChange={(e) => void handleFileSelect(field, e.target.files)}
                    />
                    {uploadingField === field.name && <small>Uploading…</small>}
                    {val && !uploadingField ? <small style={{ color: "var(--cf-site-success, #15803d)", display: "block", marginTop: 4 }}>Attached: {previewOnly ? String(val) : uploadedFiles.filter(item=>item.field_name===field.name).map(item=>item.file_name).join(", ")}</small> : null}
                  </div>
                ) : field.type === "signature" ? (
                  <SignaturePad
                    value={String(val ?? "")}
                    disabled={field.disabled}
                    onChange={(d) => updateValue(field.name, d)}
                  />
                ) : field.type === "rating" ? (
                  <div style={{ display: "inline-flex", gap: 6 }}>
                    {Array.from({ length: field.validation?.max_value ?? 5 }).map((_, i) => {
                      const star = i + 1;
                      const active = Number(val || 0) >= star;
                      return (
                        <button
                          key={star}
                          type="button"
                          disabled={field.disabled}
                          aria-label={`${star} of ${field.validation?.max_value ?? 5} stars`}
                          aria-pressed={Number(val || 0) === star}
                          onClick={() => updateValue(field.name, star)}
                          style={{
                            border: "1px solid #d6dcec",
                            borderRadius: 6,
                            padding: "4px 10px",
                            background: active ? "var(--cf-site-warning, #a16207)" : "var(--cf-public-field-bg, var(--cf-site-surface, #fff))",
                            color: active ? "var(--cf-site-on-warning, #fff)" : mutedText,
                            cursor: "pointer",
                            fontWeight: 700,
                          }}
                        >
                          ★ {star}
                        </button>
                      );
                    })}
                  </div>
                ) : field.type === "range" ? (
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <input
                      id={`fld-${field.field_key}`}
                      {...inputAccessibility}
                      type="range"
                      min={field.validation?.min_value ?? 0}
                      max={field.validation?.max_value ?? 100}
                      value={Number(val || 0)}
                      disabled={field.disabled}
                      style={{ flex: 1 }}
                      onChange={(e) => updateValue(field.name, e.target.value)}
                    />
                    <strong>{String(val || 0)}</strong>
                  </div>
                ) : (
                  <input
                    id={`fld-${field.field_key}`}
                    {...inputAccessibility}
                    type={
                      field.type === "email"
                        ? "email"
                        : field.type === "number" || field.type === "currency"
                          ? "number"
                          : field.type === "phone"
                            ? "tel"
                            : field.type === "url" || field.type === "website"
                              ? "url"
                              : field.type === "date"
                                  ? "date"
                                  : field.type === "time"
                                    ? "time"
                                    : field.type === "datetime"
                                      ? "datetime-local"
                                      : field.type === "color"
                                        ? "color"
                                        : "text"
                    }
                    step={field.type === "currency" ? "0.01" : undefined}
                    style={field.type === "color" ? { ...customInputStyle, width: 64, padding: 4 } : customInputStyle}
                    placeholder={field.placeholder}
                    disabled={field.disabled}
                    readOnly={field.readonly}
                    value={String(val ?? "")}
                    onChange={(e) => updateValue(field.name, e.target.value)}
                  />
                )}

                {field.description && !LAYOUT_FIELD_TYPES.has(field.type) && (
                  <small id={descriptionId} style={{ display: "block", marginTop: 4, color: mutedText, fontSize: 12 }}>{field.description}</small>
                )}
                {field.help_text && (
                  <small id={helpId} style={{ display: "block", marginTop: 2, color: mutedText, fontSize: 11.5 }}>{field.help_text}</small>
                )}
                {err && (
                  <small id={errorId} role="alert" style={{ display: "block", marginTop: 4, color: "var(--cf-site-danger, #dc2626)", fontSize: 12 }}>
                    {err}
                  </small>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent:
            visibleSteps.length > 1
              ? "space-between"
              : styling.buttonAlignment === "center"
                ? "center"
                : styling.buttonAlignment === "right"
                  ? "flex-end"
                  : "flex-start",
          gap: 10,
          marginTop: 22,
        }}
      >
        {visibleSteps.length > 1 && safeStepIdx > 0 ? (
          <button
            type="button"
            className="cf-button"
            onClick={() => setStepIdx((s) => Math.max(0, s - 1))}
          >
            Previous
          </button>
        ) : visibleSteps.length > 1 ? <span /> : null}

        {visibleSteps.length > 1 && safeStepIdx < visibleSteps.length - 1 ? (
          <button
            type="button"
            style={{
              border: 0,
              padding: buttonPad,
              borderRadius: styling.buttonRadius || "8px",
              background: actionColor,
              color: actionText,
              fontWeight: 600,
              cursor: "pointer",
            }}
            onClick={() => {
              if (validateStepFields(stepFields)) {
                setStepIdx((s) => Math.min(visibleSteps.length - 1, s + 1));
              }
            }}
          >
            Next Step
          </button>
        ) : (
          <button
            type="submit"
            disabled={submitting}
            style={{
              border: 0,
              padding: buttonPad,
              borderRadius: styling.buttonRadius || "8px",
              background: actionColor,
              color: actionText,
              fontWeight: 600,
              cursor: submitting ? "wait" : "pointer",
              opacity: submitting ? 0.75 : 1,
            }}
          >
            {submitting ? settings.loading_text : settings.submit_text || "Submit"}
          </button>
        )}
      </div>
    </form>
  );
}
