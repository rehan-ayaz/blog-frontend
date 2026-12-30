const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

// Use the same-origin proxy locally and the configured public API elsewhere.
export function publicBrowserApiOrigin(configuredOrigin: string, development: boolean, hostname: string): string {
  // Retain the call signature; local production previews also use Next's proxy
  // so they do not need production CSP to permit cross-port HTTP connections.
  void development;
  return LOOPBACK_HOSTS.has(hostname) ? "" : configuredOrigin;
}

export function browserApiOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
  return publicBrowserApiOrigin(configured, process.env.NODE_ENV === "development", window.location.hostname);
}

// Allow an additional configured HTTP loopback origin in development.
export function publicConnectSourceDirective(configuredOrigin: string | undefined, development: boolean): string {
  const sources = new Set(["'self'", ...(development ? ["http://localhost:4000", "http://127.0.0.1:4000"] : []), "https:"]);
  if (development && configuredOrigin) {
    try {
      const url = new URL(configuredOrigin);
      if (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname) &&
        !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash) {
        sources.add(url.origin);
      }
    } catch { /* invalid config never broadens the policy */ }
  }
  return "connect-src " + [...sources].join(" ");
}
