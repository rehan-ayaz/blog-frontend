export type PostSnapshot = {
  revision: string;
  manifestEtag: string | null;
  postsEtag: string | null;
  payload: { items: unknown[] };
  checkedAt: number;
};

export async function fetchPostSnapshot(
  api: string, current: PostSnapshot | null, signal: AbortSignal,
  fetcher: typeof fetch = fetch, checkedAt = Date.now()
): Promise<PostSnapshot | null> {
  const init = { cache: "no-store", credentials: "omit", signal } as const;
  const manifestResponse = await fetcher(api + "/api/manifest", {
    ...init, headers: current?.manifestEtag ? {"If-None-Match": current.manifestEtag} : undefined
  });
  if (manifestResponse.status === 304 || !manifestResponse.ok) return null;
  const manifest: { revision?: unknown; version?: unknown } = await manifestResponse.json();
  if (!manifest || typeof manifest !== "object") return null;
  const revision = typeof manifest.revision === "string" ? manifest.revision
    : typeof manifest.version === "number" && Number.isSafeInteger(manifest.version) ? String(manifest.version) : null;
  if (revision === null || current?.revision === revision) return null;

  // Confirm the revision with the smallest page; content itself renders on SSR.
  const posts = await fetcher(api + "/api/posts?limit=1", {
    ...init, headers: current?.postsEtag ? {"If-None-Match": current.postsEtag} : undefined
  });
  // Do not associate old response data with a newer manifest. Rollouts can be
  // mixed briefly and a publish may happen between the two requests.
  if (typeof manifest.revision === "string" && posts.headers.get("X-Content-Revision") !== revision) return null;
  const manifestEtag = manifestResponse.headers.get("ETag");
  if (posts.status === 304 && current) {
    return { ...current, revision, manifestEtag, postsEtag: posts.headers.get("ETag") ?? current.postsEtag, checkedAt };
  }
  if (!posts.ok) return null;
  const payload: PostSnapshot["payload"] = await posts.json();
  if (!payload || !Array.isArray(payload.items)) return null;
  return { revision, manifestEtag, postsEtag: posts.headers.get("ETag"), payload: { items: [] }, checkedAt };
}
