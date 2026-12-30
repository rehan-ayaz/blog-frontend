const retryKey = "contentflow:chunk-recovery:v1";
const retryWindowMs = 120_000;

export function isChunkLoadError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { name, message } = error as { name?: unknown; message?: unknown };
  if (name === "ChunkLoadError") return true;
  return typeof message === "string" && /^(?:Loading (?:CSS )?chunk [\w.-]+ failed[.\s(]|Failed to fetch dynamically imported module:|Importing a module script failed\b|error loading dynamically imported module\b)/i.test(message);
}

/** Only auto-reload low-risk read-only landing/list routes. Editors, forms,
 * settings, and all unknown routes require intentional user confirmation. */
export function canAutoReloadChunk(pathname: string, search: string) {
  const path = pathname.replace(/\/$/, "") || "/";
  if (search) {
    if (path !== "/admin/posts") return false;
    const params = new URLSearchParams(search);
    return [...params.keys()].length === 1 && ["all", "published", "draft", "scheduled", "trash"].includes(params.get("status") || "");
  }
  return ["/", "/admin", "/admin/pages", "/admin/posts"].includes(path);
}

/** A single cross-route retry budget per tab. Storage failure disables the
 * automatic retry; reloading repeatedly could discard in-progress work. */
export function reserveChunkReload(storage: Pick<Storage, "getItem" | "setItem">, now: number): boolean {
  try {
    const value = storage.getItem(retryKey);
    if (value !== null) {
      const previous = Number(value);
      if (Number.isFinite(previous) && now - previous < retryWindowMs) return false;
    }
    storage.setItem(retryKey, String(now));
    return storage.getItem(retryKey) === String(now);
  } catch {
    return false;
  }
}