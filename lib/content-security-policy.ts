import { publicConnectSourceDirective } from "./public-api-origin";

export function isAdminDocument(pathname: string) {
  return pathname === "/cf-panel" || pathname === "/cf-panel/" ||
    pathname === "/cf-admin" || pathname === "/cf-admin/" ||
    pathname === "/admin" || pathname.startsWith("/admin/");
}

// Links crossing the public/admin document boundary must perform a real
// navigation so the previous document's scripts and nonce aren't retained.
export function isAdminNavigation(href: string) {
  try { return isAdminDocument(decodeURIComponent(new URL(href, "https://contentflow.invalid/").pathname)); }
  catch { return false; }
}


type PolicyOptions = { nonce: string; development: boolean; admin: boolean; configuredOrigin?: string };

// The admin API/browser is normally same-origin. Direct API-key verification
// uses the configured HTTPS API origin and only development uses local HTTP.
function adminApiSources(configured: string | undefined, development: boolean): string[] {
  const sources = new Set<string>();
  if (development) {
    sources.add("http://localhost:4000");
    sources.add("http://127.0.0.1:4000");
  }
  if (configured) {
    try {
      const url = new URL(configured);
      const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
      if ((url.protocol === "https:" || development && local && url.protocol === "http:") &&
          !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash) sources.add(url.origin);
    } catch { /* invalid configuration cannot broaden CSP */ }
  }
  return [...sources];
}


/** Generated per request so Next streaming scripts carry the same nonce.
 * Only development needs eval for Webpack/HMR. Inline styles are needed for
 * Monaco, UI themes and embeds, but inline scripts are never allowed. */
export function documentSecurityPolicy({ nonce, development, admin, configuredOrigin }: PolicyOptions) {
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(nonce)) throw new Error("Invalid CSP nonce");
  const recaptchaScripts = "https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/";
  const publicScripts = "https://www.googletagmanager.com https://*.googlesyndication.com https://*.g.doubleclick.net ";
  const script = "script-src 'nonce-" + nonce + "' 'strict-dynamic' 'self' " + (admin ? "" : publicScripts) + recaptchaScripts + (development ? " 'unsafe-eval'" : "");
  const apiSources = adminApiSources(configuredOrigin, development);
  const common = [
    "default-src 'self'",
    script,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https: http:",
    "font-src 'self' data:",
    admin ? ["connect-src 'self' blob: https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://recaptcha.google.com/recaptcha/", ...apiSources].join(" ") : publicConnectSourceDirective(configuredOrigin, development),
    admin ? ["frame-src 'self' blob: https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/ https://www.youtube.com https://youtube.com https://www.youtube-nocookie.com https://player.vimeo.com", ...apiSources].join(" ") : "frame-src 'self' https:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
    "form-action 'self'"
  ];
  if (admin) common.push(
    "script-src-attr 'none'",
    "worker-src 'self' blob:",
    "media-src 'self' blob: data: https: http:"
  );
  return common.join("; ");
}
