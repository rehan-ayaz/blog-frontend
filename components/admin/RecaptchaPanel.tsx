"use client";

import { useState, type FormEvent } from "react";
import { recaptchaAction, recaptchaUpdate, type RecaptchaAction, type RecaptchaSettings } from "@/backend/src/google/recaptcha-contracts";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminFeedback, AdminPanelHeader, AdminResult, AdminStatus, type AdminMessage } from "@/components/admin/AdminPage";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";
import { GoogleCredentialField } from "./GoogleCredentialField";

const endpoint = "/api/admin/google/recaptcha";
const descriptions: Record<RecaptchaAction, string> = {
  contact: "Contact Form",
  comment: "Article Comments",
  newsletter: "Newsletter Signup",
  login: "Admin Login",
  signup: "Admin Signup"
};
const methods = [
  {
    value: "v2_checkbox", title: "v2 Checkbox", description: "A visible checkbox; Google can ask the visitor to complete a challenge.",
    guide: "https://developers.google.com/recaptcha/docs/display"
  },
  {
    value: "v2_invisible", title: "v2 Invisible", description: "Runs at submit time. Google can still present a challenge if needed.",
    guide: "https://developers.google.com/recaptcha/docs/invisible"
  },
  {
    value: "v3", title: "v3 Score-Based", description: "Scores each protected action without a checkbox. Set a score threshold below.",
    guide: "https://developers.google.com/recaptcha/docs/v3"
  },
  {
    value: "enterprise", title: "Enterprise Score-Based", description: "Uses Google Cloud assessments and needs the server-side assessment API configured.",
    guide: "https://docs.cloud.google.com/recaptcha/docs/create-assessment-website"
  }
] as const;

type Configuration = { available: boolean; enterpriseAvailable: boolean; localDevelopment: boolean; secretConfigured: boolean; updatedAt: string | null; settings: RecaptchaSettings };

function ProtectionForm({ configuration }: { configuration: Configuration }) {
  const [saved, setSaved] = useState(configuration);
  const [editing, setEditing] = useState(!configuration.settings.siteKey);
  const [draft, setDraft] = useState(configuration.settings);
  const [secret, setSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<AdminMessage>();

  async function save(event: FormEvent) {
    event.preventDefault();
    const parsed = recaptchaUpdate.safeParse({ ...draft, ...(secret.trim() ? { secret } : {}) });
    if (!parsed.success) {
      setMessage({ text: "Enter a valid site key, select the forms to protect, and set a minimum score between 0.1 and 1.", error: true });
      return;
    }
    const protectsLogin = draft.enabled && draft.forms.includes("login");
    const changesLoginProtection = !saved.settings.enabled || !saved.settings.forms.includes("login") || saved.settings.siteKey !== draft.siteKey || saved.settings.version !== draft.version || !!secret;
    if (protectsLogin && changesLoginProtection && !window.confirm("Confirm these keys are valid for this hostname. Login will reject attempts if Google cannot verify the challenge.")) return;
    if (secret && saved.secretConfigured && !window.confirm("Replace the stored reCAPTCHA secret?")) return;
    setSaving(true);
    setMessage(undefined);
    try {
      const result = await adminFetch<Configuration>(endpoint, { method: "PUT", body: JSON.stringify(parsed.data) });
      setSaved(result);
      setDraft(result.settings);
      setSecret("");
      setEditing(!result.settings.siteKey);
      setMessage({ text: "reCAPTCHA settings saved." });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Unable to save reCAPTCHA settings.", error: true });
    } finally {
      setSaving(false);
    }
  }

  const method = methods.find(({ value }) => value === draft.version);
  return <div className="cf-panel-body cf-form-stack">
    <div className="cf-actions">
      <AdminStatus value={saved.settings.enabled ? saved.available ? "configured" : "unavailable" : "disabled"} />
      {saved.updatedAt && <span className="cf-list-count">Last updated {new Date(saved.updatedAt).toLocaleString()}</span>}
    </div>
    {message && <AdminFeedback message={message} />}
    {!editing ? <>
      <GoogleCredentialField label="Public Site Key" value={saved.settings.siteKey} />
      <p className="cf-list-count">Verification method: {methods.find(item => item.value === saved.settings.version)?.title}</p>
      {saved.settings.enabled && saved.available && <p className="cf-panel-copy">The connected verification method is available as a security field in the Form Builder. Add it to a form to require verification on submission.</p>}
      {saved.secretConfigured && <p className="cf-list-count">Secret key stored</p>}
      <div><button type="button" className="cf-button" onClick={() => setEditing(true)}>Edit Setup</button></div>
    </> : <form className="cf-form-stack" onSubmit={save}>
      <fieldset className="cf-form-stack" disabled={saving}>
        <label className="cf-field"><span>Verification Method</span>
          <select className="cf-input" value={draft.version} onChange={(event) => {
            const next = methods.find(({ value }) => value === event.currentTarget.value);
            if (!next) return;
            setDraft({ ...draft, version: next.value });
            setSecret("");
            setMessage(undefined);
          }}>
            {methods.map(({ value, title }) => <option key={value} value={value}>{title}</option>)}
          </select>
          {method && <small>{method.description} <a href={method.guide} target="_blank" rel="noopener noreferrer">Google setup guide</a></small>}
          {draft.version === "enterprise" && !saved.enterpriseAvailable && <small>The Enterprise assessment API is disabled in the backend environment.</small>}
        </label>
        <GoogleCredentialField id="google-recaptcha-key" label="Public Site Key" maxLength={128} required={draft.enabled}
          value={draft.siteKey} change={(siteKey) => setDraft({ ...draft, siteKey: siteKey.trim() })}
          help="Use the matching key and allow this deployment’s exact hostname." />
        {draft.version !== "enterprise" && <GoogleCredentialField key={draft.version} id="google-recaptcha-secret" label="Secret Key" autoComplete="new-password" maxLength={160} value={secret}
          placeholder={saved.secretConfigured && saved.settings.version === draft.version && saved.settings.siteKey === draft.siteKey ? "Secret stored for this key" : undefined}
          change={setSecret} help="Leave blank to keep the saved secret when the site key and version are unchanged." />}
        {(draft.version === "v3" || draft.version === "enterprise") && <div className="cf-field">
          <label htmlFor="google-recaptcha-score">Minimum Score</label>
          <input id="google-recaptcha-score" className="cf-input" type="number" min="0.1" max="1" step="0.1" required
            value={draft.minimumScore || ""} onChange={(event) => setDraft({ ...draft, minimumScore: Number(event.target.value) })} />
        </div>}
        <fieldset className="cf-form-stack cf-google-protection-forms">
          <legend className="cf-cell-title">Protected Forms</legend>
          {recaptchaAction.options.map((form) => <label key={form} className="cf-check">
            <input type="checkbox" className="cf-check-input" checked={draft.forms.includes(form)}
              onChange={(event) => setDraft({ ...draft, forms: event.target.checked ? [...draft.forms, form] : draft.forms.filter((item) => item !== form) })} />
            {descriptions[form]}
          </label>)}
        </fieldset>
        <details className="cf-google-setup-options">
          <summary className="cf-cell-title">Failure and development settings</summary>
          <div className="cf-form-stack">
            <div className="cf-field"><label htmlFor="google-recaptcha-failure">Failed Verification Action</label>
              <select id="google-recaptcha-failure" className="cf-input" value={draft.failureAction} onChange={(event) => setDraft({ ...draft, failureAction: event.currentTarget.value === "reject" ? "reject" : "retry" })}>
                <option value="retry">Reject and prompt to retry</option>
                <option value="reject">Reject submission</option>
              </select></div>
            <label className="cf-check"><input type="checkbox" className="cf-check-input" checked={draft.developmentOnly}
              disabled={!saved.localDevelopment && !draft.developmentOnly} onChange={(event) => setDraft({ ...draft, developmentOnly: event.target.checked })} />
              Restrict this configuration to local development</label>
          </div>
        </details>
        <label className="cf-check">
          <input type="checkbox" className="cf-check-input" disabled={draft.version === "enterprise" && !saved.enterpriseAvailable && !draft.enabled}
            checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} />
          Enable reCAPTCHA
        </label>
        <div className="cf-actions">
          <button type="submit" className="cf-button cf-button-primary"><AdminOutlineIcon name="check" size={17} /> {saving ? "Saving…" : "Save Protection Settings"}</button>
          {saved.settings.siteKey && <button type="button" className="cf-button" onClick={() => {
            setDraft(saved.settings); setSecret(""); setEditing(false);
          }}>Cancel</button>}
        </div>
      </fieldset>
    </form>}
  </div>;
}

export function RecaptchaPanel() {
  const resource = useAdminResource<Configuration>(endpoint);
  return <section className="cf-panel" aria-label="Google reCAPTCHA protection">
    <AdminPanelHeader title="Google reCAPTCHA" icon="integrations" />
    {resource.data ? <ProtectionForm configuration={resource.data} /> : <AdminResult {...resource} empty="No reCAPTCHA settings available" icon="integrations">{null}</AdminResult>}
  </section>;
}
