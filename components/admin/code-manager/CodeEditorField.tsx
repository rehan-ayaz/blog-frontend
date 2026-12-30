"use client";

import { AdminMonacoEditor } from "../AdminMonacoEditor";
import type { ValidationMessage } from "./types";

export function CodeEditorField({
  value,
  onChange,
  codeType,
  readOnly = false,
  validationMessages = [],
  maxSizeBytes = 100000
}: {
  value: string;
  onChange: (next: string) => void;
  codeType: "html" | "css" | "js";
  readOnly?: boolean;
  validationMessages?: ValidationMessage[];
  maxSizeBytes?: number;
}) {
  const lines = Math.max(8, value.split("\n").length);
  const byteSize = new TextEncoder().encode(value).length;

  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8
        }}
      >
        <span className="cf-field-hint">
          Mode: <strong>{codeType.toUpperCase()}</strong> &middot; {lines} lines &middot;{" "}
          {byteSize.toLocaleString()} / {maxSizeBytes.toLocaleString()} bytes
        </span>
      </div>

      <AdminMonacoEditor label={codeType.toUpperCase() + " code editor"}
        language={codeType === "js" ? "javascript" : codeType} value={value} onChange={onChange}
        readOnly={readOnly} rows={10} />

      {validationMessages.length > 0 && (
        <div style={{ display: "grid", gap: 4 }}>
          {validationMessages.map((msg, i) => (
            <div
              key={i}
              style={{
                fontSize: 12,
                padding: "6px 10px",
                borderRadius: 6,
                background: msg.level === "error" ? "#fef2f2" : "#fffbeb",
                color: msg.level === "error" ? "#b91c1c" : "#92400e",
                border: `1px solid ${msg.level === "error" ? "#fecaca" : "#fde68a"}`
              }}
            >
              <strong>{msg.level === "error" ? "Error:" : "Warning:"}</strong> {msg.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
