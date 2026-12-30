"use client";

import { useRef } from "react";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";

export function AdminSearchInput({
  id,
  value,
  onChange,
  placeholder = "Search…",
  ariaLabel,
  disabled = false,
  className = "",
}: {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className={`cf-search-field ${className}`.trim()}>
      <AdminOutlineIcon name="seo" size={16} />
      <input
        ref={inputRef}
        id={id}
        type="search"
        className={`cf-input ${value ? "cf-input-has-clear" : ""}`.trim()}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && !disabled && (
        <button
          type="button"
          className="cf-search-clear"
          aria-label="Clear search"
          onClick={() => {
            onChange("");
            inputRef.current?.focus();
          }}
        >
          ×
        </button>
      )}
    </div>
  );
}
