import { canonicalUrlInput } from "./seo-editor-options.js";

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

function preferredPath(path: string) {
  try { return decodeURI(path).replace(/\/$/, "") || "/"; }
  catch { return path.replace(/\/$/, "") || "/"; }
}

/** Local development can use either loopback hostname, but a different protocol,
 *  port, public host, query or fragment is never silently treated as self-canonical. */
export function isSelfCanonical(value: string, target: URL, publicSite: string | URL): boolean {
  if (!value.trim()) return true;
  const parsed = canonicalUrlInput.safeParse(value);
  if (!parsed.success) return false;
  const canonical = new URL(parsed.data, target);
  const site = new URL(publicSite);
  const localAlias = loopbackHosts.has(site.hostname) &&
    loopbackHosts.has(target.hostname) && loopbackHosts.has(canonical.hostname) &&
    site.protocol === target.protocol && site.protocol === canonical.protocol &&
    site.port === target.port && site.port === canonical.port;
  return (canonical.origin === target.origin || localAlias) &&
    preferredPath(canonical.pathname) === preferredPath(target.pathname) &&
    !canonical.search && !canonical.hash;
}
