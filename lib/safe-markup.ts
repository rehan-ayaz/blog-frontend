/** Encode plain text before inserting editor-generated HTML. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
}

/** Preserve supported media URLs; never insert executable URL schemes. */
export function safeMediaUrl(value: string): string {
  try {
    const url = new URL(value, "https://contentflow.invalid");
    return ["http:", "https:"].includes(url.protocol) ? escapeHtml(value) : "";
  } catch { return ""; }
}

/** Accept the optional outer style wrapper without rewriting CSS content. */
export function normalizeStyleContent(value: string): string {
  const wrapped = value.trim().match(/^<style\b[^>]*>([\s\S]*)<\/style\s*>$/i);
  return wrapped?.[1] ?? value;
}

/** CSS escapes preserve text while preventing the HTML parser closing SSR style. */
export function serializeStyleContent(value: string): string {
  return normalizeStyleContent(value).replace(/</g, "\\3c ");
}
