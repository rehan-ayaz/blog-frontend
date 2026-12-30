import sanitizeHtml from "sanitize-html";
import { RICH_CONTENT_SANITIZE_OPTIONS } from "@/backend/src/utils/sanitize";

const savedTags = RICH_CONTENT_SANITIZE_OPTIONS.allowedTags;
const pastedEmbeds = new Set(["iframe", "video", "audio", "source"]);
const clipboardOptions: sanitizeHtml.IOptions = {
  ...RICH_CONTENT_SANITIZE_OPTIONS,
  allowedTags: Array.isArray(savedTags) ? savedTags.filter((tag) => !pastedEmbeds.has(tag)) : undefined,
  allowedAttributes: {
    "*": ["style"],
    a: ["href", "title", "target", "rel"],
    img: ["src", "alt", "title", "width", "height"],
    td: ["colspan", "rowspan"],
    th: ["colspan", "rowspan"]
  },
  allowedStyles: {
    "*": {
      ...RICH_CONTENT_SANITIZE_OPTIONS.allowedStyles?.["*"],
      "font-style": [/^(?:normal|italic|oblique)$/i],
      "text-decoration": [/^(?:none|(?:underline|line-through)(?:\s+(?:underline|line-through))?)$/i],
      "text-decoration-line": [/^(?:none|(?:underline|line-through)(?:\s+(?:underline|line-through))?)$/i]
    }
  },
  transformTags: {
    ...RICH_CONTENT_SANITIZE_OPTIONS.transformTags,
    "*": (tagName, attribs) => {
      const level = attribs.role?.toLowerCase() === "heading" ? attribs["aria-level"] : undefined;
      const officeHeading = attribs.class?.match(/(?:^|\s)MsoHeading([1-6])(?:\s|$)/i)?.[1];
      const heading = level && /^[1-6]$/.test(level) ? level : officeHeading;
      return { tagName: heading ? `h${heading}` : tagName, attribs };
    }
  }
};

export function formatEditorClipboard(html: string): string {
  const fragment = document.createElement("template");
  fragment.innerHTML = sanitizeHtml(html, clipboardOptions);

  // Browser and document clipboards often encode emphasis as inline CSS.
  // Store it as editor HTML so the same formatting survives the save sanitizer.
  for (const element of fragment.content.querySelectorAll<HTMLElement>("span[style], a[style], p[style], h1[style], h2[style], h3[style], h4[style], h5[style], h6[style], li[style]")) {
    const { style } = element;
    const decoration = (style.textDecorationLine || style.textDecoration).split(/\s+/);
    const marks = [
      ["em", /^(italic|oblique)$/i.test(style.fontStyle)],
      ["u", decoration.includes("underline")],
      ["s", decoration.includes("line-through")]
    ] as const;
    style.removeProperty("font-style");
    style.removeProperty("text-decoration");
    style.removeProperty("text-decoration-line");
    if (!element.getAttribute("style")) element.removeAttribute("style");
    for (const [tag, enabled] of marks) {
      if (!enabled || !element.hasChildNodes()) continue;
      const mark = document.createElement(tag);
      mark.append(...element.childNodes);
      element.append(mark);
    }
  }

  return fragment.innerHTML;
}
