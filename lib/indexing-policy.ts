/** Security boundary for indexing, separate from authentication and public crawl settings. */
export const privateIndexPrefixes = [
  "/admin", "/cf-admin", "/cf-panel", "/api", "/blog/preview", "/uploads/forms",
  "/login", "/signin", "/sign-in", "/register", "/signup", "/sign-up",
  "/forgot-pws", "/forgot-password", "/reset-password"
] as const;
export const privateResourcePrefixes = ["/api", "/uploads/forms"] as const;
export const privateDocumentPrefixes = privateIndexPrefixes.filter(path => !privateResourcePrefixes.some(resource => resource === path));
export const privateRobots = { index: false, follow: false } as const;
export const privateRobotsHeader = "noindex, nofollow";
export function isPrivateIndexPath(path: string): boolean {
  let normalized = path.split(/[?#]/, 1)[0] || "/";
  try { normalized = decodeURIComponent(normalized); } catch { return true; }
  normalized = normalized.replace(/\\/g, "/").replace(/\/+/g, "/").toLowerCase();
  if (normalized.split("/").some(part => part === "." || part === "..")) return true;
  return privateIndexPrefixes.some(prefix => normalized === prefix || normalized.startsWith(prefix + "/"));
}