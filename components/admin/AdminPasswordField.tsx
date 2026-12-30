"use client";

import { useId, useState, type ComponentProps } from "react";
import { AdminOutlineIcon } from "./AdminIcons";
import { generateStrongPassword, passwordStrength, MAX_PASSWORD_LENGTH } from "@/backend/src/password-policy";
import styles from "./AdminPasswordField.module.css";

type Props = Omit<ComponentProps<"input">, "type" | "value" | "onChange" | "id" | "className"> & {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  mode: "new" | "existing" | "provider";
  variant?: "dashboard" | "auth";
  label?: string;
  allowMedium?: boolean;
  onAllowMediumChange?: (allowed: boolean) => void;
};

export default function AdminPasswordField({
  id, value, onChange, mode, variant = "dashboard", label = "Password",
  allowMedium = false, onAllowMediumChange, disabled, required, ...inputProps
}: Props) {
  const fallbackId = useId();
  const inputId = id ?? fallbackId;
  const [visible, setVisible] = useState(false);
  const [notice, setNotice] = useState("");
  const strength = passwordStrength(value);
  const newPassword = mode === "new";
  const auth = variant === "auth";
  const showStrength = mode !== "provider";
  const weak = !!value && strength === "Weak";
  const allowed = newPassword && allowMedium && strength === "Medium";
  function update(next: string) {
    onAllowMediumChange?.(false);
    setNotice("");
    onChange(next);
  }
  function generate() {
    try {
      update(generateStrongPassword());
      setNotice("Strong password generated.");
    } catch { setNotice("Secure password generation is unavailable."); }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setNotice("Password copied.");
    } catch { setNotice("Could not copy automatically. Use Show and copy manually."); }
  }
  return <div className={styles.field + (auth ? " mb-3" : "")}>
    <div className={styles.inputWrap + (auth ? " ad-auth-feilds " + styles.auth : "")}>
      <input {...inputProps} id={inputId} className={auth ? "ad-input" : "cf-input"}
        type={visible ? "text" : "password"} value={value}
        maxLength={inputProps.maxLength ?? (mode === "provider" ? 512 : MAX_PASSWORD_LENGTH)}
        required={required} disabled={disabled} spellCheck={false}
        autoComplete={inputProps.autoComplete ?? (newPassword ? "new-password" : mode === "existing" ? "current-password" : "off")}
        aria-label={inputProps["aria-label"] ?? label}
        aria-describedby={showStrength ? inputId + "-strength" : inputProps["aria-describedby"]}
        aria-invalid={newPassword && weak ? true : undefined}
        onChange={(event) => update(event.currentTarget.value)} />
      {auth && <span className="ad-auth-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
      </span>}
      <button type="button" className={styles.eye} disabled={disabled}
        aria-controls={inputId} aria-label={(visible ? "Hide " : "Show ") + label} title={(visible ? "Hide " : "Show ") + label}
        aria-pressed={visible} onClick={() => setVisible(v => !v)}>
        <AdminOutlineIcon name={visible ? "eye-off" : "eye"} size={18} />
      </button>
    </div>
    {showStrength && (newPassword || value) && <div id={inputId + "-strength"} className={styles.info} aria-live="polite">
      <div className={styles.strengthRow}>
        <span className={styles.status} data-strength={value ? strength.toLowerCase() : "empty"}>
          {value ? strength : "Password strength"}
        </span>
        <span className={styles.meter} aria-hidden="true" data-strength={value ? strength.toLowerCase() : "empty"}>
          <i /><i /><i />
        </span>
      </div>
      {newPassword && <div className={styles.actions}>
        <button type="button" className={styles.action} disabled={disabled} onClick={generate}>
          <AdminOutlineIcon name="refresh" size={15} /> Generate
        </button>
        <button type="button" className={styles.action} disabled={disabled || !value} onClick={() => void copy()}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg> Copy
        </button>
        {value && strength === "Medium" && <button type="button" className={styles.allow} disabled={disabled || allowed}
          aria-pressed={allowed} onClick={() => onAllowMediumChange?.(true)}>{allowed ? "Allowed" : "Allow"}</button>}
      </div>}
      {newPassword && value && strength === "Weak" && <small className={styles.hint}>Use a longer, less predictable password.</small>}
      {newPassword && value && strength === "Medium" && !allowed && <small className={styles.hint}>Improve strength or select Allow to continue.</small>}
      {mode === "existing" && weak && <small className={styles.hint}>Existing passwords can still sign in. Consider upgrading your password.</small>}
      {notice && <small className={styles.hint} role="status">{notice}</small>}
    </div>}
  </div>;
}

