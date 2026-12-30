export { readingLanguage } from "./article-reader-language";

const inlineEmpty = new Set(["area", "br", "col", "hr", "img", "source", "wbr"]);
const ignored = "script, style, template, noscript, nav, aside, footer, form, button, input, select, textarea, pre, code, kbd, samp, iframe, audio, video, ins, [hidden], [aria-hidden='true'], [data-ad-position], .cf-ad-slot-preview, .screen-reader-text, .sr-only, .visually-hidden";
const blocks = "p, h1, h2, h3, h4, h5, h6, li, blockquote, figcaption, tr, div";

function normalize(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function compareText(value: string) {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

// The input is balanced, sanitized article HTML. Split only between top-level nodes.
export function splitArticleIntroduction(html: string): [string, string] | null {
  let depth = 0;
  let paragraphStart = -1;
  for (const match of html.matchAll(/<\/?([a-z][a-z\d]*)(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi)) {
    const token = match[0];
    const tag = match[1]!.toLowerCase();
    if (inlineEmpty.has(tag) || token.endsWith("/>")) continue;
    const end = match.index + token.length;
    if (token.startsWith("</")) {
      depth--;
      if (tag === "p" && depth === 0 && paragraphStart >= 0) {
        const paragraph = html.slice(paragraphStart, match.index)
          .replace(/<[^>]*>|&nbsp;|&#160;/g, "").trim();
        if (/[\p{L}\p{N}]/u.test(paragraph)) return [html.slice(0, end), html.slice(end)];
        paragraphStart = -1;
      }
    } else {
      if (tag === "p" && depth === 0) paragraphStart = end;
      depth++;
    }
  }
  return null;
}

export function readArticleText(article: Element, title: string, excerpt: string) {
  const parts: string[] = [];
  let buffer = "";
  function flush() {
    const value = normalize(buffer);
    if (value) parts.push(value);
    buffer = "";
  }
  function visit(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) {
      buffer += node.textContent ?? "";
      return;
    }
    if (!(node instanceof Element) || node.matches(ignored)) return;
    const { display, visibility } = getComputedStyle(node);
    if (display === "none" || visibility === "hidden" || visibility === "collapse") return;
    if (node.matches("br, hr")) {
      flush();
      return;
    }
    const block = node.matches(blocks);
    if (block) flush();
    if (node.matches("td, th")) buffer += " ";
    node.childNodes.forEach(visit);
    if (block) flush();
  }
  for (const section of article.querySelectorAll("[data-reader-content]")) {
    visit(section);
    flush();
  }

  return formatArticleReaderText(parts, title, excerpt);
}

/** Format the article for browser speech, including summary deduplication. */
export function formatArticleReaderText(parts: string[], title: string, excerpt: string) {
  const content = compareText(parts.join(" "));
  const summary = compareText(excerpt);
  const seen = new Set<string>();
  return [title, ...(summary && !(` ${content} `).includes(` ${summary} `) ? [excerpt] : []), ...parts]
    .map(normalize)
    .filter((part) => {
      const key = compareText(part);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((part) => /[.!?۔؟…:]$/u.test(part) ? part : part + ".")
    .join(" ");
}

export function speechChunks(text: string) {
  const limit = 220;
  const chunks: { start: number; end: number }[] = [];
  let start = 0;
  while (start < text.length) {
    const boundary = Math.min(start + limit, text.length);
    let end = boundary;
    if (boundary < text.length) {
      const window = text.slice(start, boundary);
      const sentence = [...window.matchAll(/[.!?۔؟…]\s+/gu)].at(-1);
      if (sentence && sentence.index >= limit / 3) end = start + sentence.index + sentence[0].length;
      else {
        const space = window.lastIndexOf(" ");
        if (space > 0) end = start + space + 1;
        else if (/[\uD800-\uDBFF]/.test(text[boundary - 1] ?? "")) end--;
      }
    }
    chunks.push({ start, end });
    start = end;
  }
  return chunks;
}
