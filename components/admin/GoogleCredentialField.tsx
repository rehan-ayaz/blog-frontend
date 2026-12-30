"use client";

import { useId, useState, type ComponentProps } from "react";
import { AdminOutlineIcon } from "./AdminIcons";

type CredentialProps = Omit<ComponentProps<"input">, "type" | "value" | "onChange"> & {
  label: string;
  value: string;
  help?: string;
  change?: (value: string) => void;
};

export function GoogleCredentialField({ label, value, help, change, id, ...props }: CredentialProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [visible, setVisible] = useState(false);
  return <div className="cf-field">
    <label htmlFor={inputId}>{label}</label>
    <div className="cf-google-credential">
      <input {...props} id={inputId} className="cf-input" type={visible ? "text" : "password"} value={value}
        autoComplete={props.autoComplete ?? "off"} spellCheck={false} readOnly={!change}
        aria-describedby={help ? inputId + "-help" : undefined} onChange={change ? (event) => change(event.currentTarget.value) : undefined} />
      {value && <button type="button" className="cf-control cf-icon-button" aria-controls={inputId}
        aria-label={`${visible ? "Hide" : "Show"} ${label}`} title={`${visible ? "Hide" : "Show"} ${label}`}
        onClick={() => setVisible(!visible)}><AdminOutlineIcon name={visible ? "eye-off" : "eye"} size={17} /></button>}
    </div>
    {help && <small id={inputId + "-help"}>{help}</small>}
  </div>;
}
