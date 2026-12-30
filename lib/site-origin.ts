/** The trusted configured origin belongs to this isolated website deployment.
 * Never derive canonical URLs from a request-controlled Host header. */
export function validSiteOrigin(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return;
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) return;
    return url.origin;
  } catch { return undefined; }
}
const configuredOrigin = validSiteOrigin(process.env.NEXT_PUBLIC_SITE_URL);
// The loopback default supports local development and schema editor previews; production
// without a valid configured origin must not advertise/index this fallback.
export function getSiteUrl(): string { return configuredOrigin ?? "http://localhost:3000"; }
export function siteOriginAllowsIndex(): boolean {
  return Boolean(configuredOrigin) || process.env.NODE_ENV !== "production";
}