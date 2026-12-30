import { transliterate } from "transliteration";

// Offline, deterministic ASCII URLs. No translation service or API key is required.
export function toPostSlug(title: string): string {
  const normalized = title.normalize("NFKC").trim();
  if (!normalized) return "";
  const words = transliterate(normalized).toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 230).replace(/-+$/g, "");
  if (words.length >= 2) return words;
  // A stable fallback for emoji-only or scripts not represented by the transliterator.
  let hash = 2166136261;
  for (const character of normalized) hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619);
  return "article-" + (hash >>> 0).toString(36);
}

export function postSlugCandidate(base: string, attempt: number): string {
  if (attempt <= 1) return base;
  const suffix = "-" + attempt;
  return base.slice(0, 255 - suffix.length).replace(/-+$/g, "") + suffix;
}
