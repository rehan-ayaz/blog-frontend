export const defaultSiteTitle = "ContentFlow - Minimal Blog & Magazine";
export function siteBrand(siteTitle?: string | null): string {
  const title = siteTitle?.trim() || defaultSiteTitle;
  // The original seed and saved settings use different dash characters.
  return /^ContentFlow\s*[-\u2013\u2014]\s*Minimal Blog & Magazine$/i.test(title) ? "ContentFlow" : title;
}

/** Match the configured site title template, without appending an existing brand twice. */
export function publishedSeoTitle(raw: string, siteTitle?: string | null): string {
  const title = raw.trim();
  if (!title) return "";
  const brand = siteBrand(siteTitle);
  const lower = title.toLocaleLowerCase();
  const variants = [brand, siteTitle?.trim()].filter((v): v is string => Boolean(v));
  if (brand === "ContentFlow") variants.push(defaultSiteTitle, "ContentFlow \u2013 Minimal Blog & Magazine", "ContentFlow \u2014 Minimal Blog & Magazine");
  if (variants.some(v => lower === v.toLocaleLowerCase() || lower.endsWith(" | " + v.toLocaleLowerCase()))) return title;
  return title + " | " + brand;
}
