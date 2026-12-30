"use client";

export function toSlug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]+/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function AdminSlugField({
  id,
  label = "URL Slug",
  prefix = "/blog/",
  value,
  placeholder = "auto-generated-from-title",
  required = false,
  onChange,
}: {
  id: string;
  label?: string;
  prefix?: string;
  value: string;
  sourceTitle?: string;
  onChange: (nextSlug: string) => void;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <div className="cf-field">
      <label htmlFor={id}>{label}</label>
      <div className="cf-slug-input-group">
        <span className="cf-slug-prefix">{prefix}</span>
        <input
          id={id}
          className="cf-input cf-slug-input"
          value={value}
          placeholder={placeholder}
          minLength={2}
          maxLength={255}
          pattern="[a-z0-9\x2d]+"
          required={required}
          onChange={(e) => onChange(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
        />
      </div>
    </div>
  );
}
