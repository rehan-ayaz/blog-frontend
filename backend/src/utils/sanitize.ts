import sanitizeHtml from "sanitize-html";

const channel = String.raw`(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.\d+)?`;
const percent = String.raw`(?:100|[1-9]?\d)(?:\.\d+)?%`;
const component = `(?:${channel}|${percent})`;
const alpha = String.raw`(?:0(?:\.\d+)?|1(?:\.0+)?|\.\d+|(?:100|[1-9]?\d)(?:\.\d+)?%)`;
const rgbColor = new RegExp(`^rgb\\(\\s*${component}\\s*,\\s*${component}\\s*,\\s*${component}\\s*\\)$`);
const rgbaColor = new RegExp(`^rgba\\(\\s*${component}\\s*,\\s*${component}\\s*,\\s*${component}\\s*,\\s*${alpha}\\s*\\)$`);
const modernRgbColor = new RegExp(`^rgba?\\(\\s*${component}\\s+${component}\\s+${component}(?:\\s*/\\s*${alpha})?\\s*\\)$`);


export const RICH_CONTENT_SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    "h1", "h2", "h3", "h4", "h5", "h6",
    "p", "br", "hr", "blockquote", "pre", "code",
    "ul", "ol", "li", "strong", "b", "em", "i", "u", "s", "sup", "sub", "mark", "a",
    "img", "figure", "figcaption",
    "table", "thead", "tbody", "tfoot", "tr", "th", "td", "colgroup", "col",
    "video", "audio", "source", "iframe",
    "div", "span"
  ],
  allowedAttributes: {
    a: ["href", "title", "target", "rel"],
    img: ["src", "alt", "title", "width", "height", "loading", "class", "style"],
    video: ["src", "controls", "preload", "poster", "width", "height", "class", "style"],
    audio: ["src", "controls", "preload", "class", "style"],
    source: ["src", "type"],
    iframe: ["src", "width", "height", "title", "allow", "allowfullscreen", "frameborder", "class", "style"],
    td: ["colspan", "rowspan", "style", "class"],
    th: ["colspan", "rowspan", "style", "class"],
    "*": ["class", "id", "style"]
  },
  allowedSchemes: ["http", "https", "mailto", "tel"],
  allowedIframeHostnames: ["www.youtube.com", "youtube.com", "www.youtube-nocookie.com", "player.vimeo.com"],
  allowedStyles: {
    "*": {
      color: [/^#[0-9a-fA-F]{3,8}$/, rgbColor, rgbaColor, modernRgbColor],
      "background-color": [/^#[0-9a-fA-F]{3,8}$/, rgbColor, rgbaColor, modernRgbColor],
      "text-align": [/^(left|right|center|justify)$/],
      "vertical-align": [/^(top|middle|bottom)$/],
      "font-size": [/^\d+(?:\.\d+)?(px|rem|em|%)$/],
      "font-weight": [/^(normal|bold|[1-9]00)$/],
      "font-family": [/^[a-zA-Z0-9\s,'"-]+$/],
      "line-height": [/^\d+(?:\.\d+)?(px|rem|em|%)?$/],
      "letter-spacing": [/^-?\d+(?:\.\d+)?(px|em)$/],
      "text-transform": [/^(none|uppercase|lowercase|capitalize)$/],
      width: [/^\d+(?:\.\d+)?(px|%|vw|auto)$/],
      height: [/^\d+(?:\.\d+)?(px|%|vh|auto)$/],
      "max-width": [/^\d+(?:\.\d+)?(px|%|vw)$/],
      "border-radius": [/^\d+(?:\.\d+)?(px|%)$/],
      margin: [/^[\d.\spxrem%auto-]+$/],
      padding: [/^[\d.\spxrem%]+$/],
      border: [/^[\dpx\ssolid#a-fA-F]+$/],
      "grid-template-columns": [/^repeat\(\d+,\s*minmax\(0,\s*1fr\)\)$/]
    }
  },
  transformTags: {
    a: (tagName, attribs) => ({
      tagName,
      attribs: {
        ...attribs,
        ...(attribs.target === "_blank" ? { rel: "noopener noreferrer" } : {})
      }
    })
  }
};

export function sanitizeBlogHtml(dirty: string): string {
  return sanitizeHtml(dirty, RICH_CONTENT_SANITIZE_OPTIONS);
}

export function sanitizeHeadSnippet(dirty: string): string {
  const trimmed = dirty.trim();
  if (!trimmed) return "";
  return sanitizeHtml(trimmed, {
    allowedTags: ["meta", "link"],
    allowedAttributes: {
      meta: ["name", "content", "property"],
      link: ["rel", "href", "type", "sizes"]
    },
    allowVulnerableTags: false
  });
}
