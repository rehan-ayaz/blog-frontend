type RevisionQuery = (sql: string) => Promise<{ rows: Array<{ revision: unknown }> }>;

export function postListRevision(version: string, scopedVersion: number): string {
  return `${version}:list${scopedVersion}`;
}

export function matchesContentEtag(header: string | undefined, etag: string): boolean {
  const expected = etag.replace(/^W\//, "");
  return header?.split(",").some((value) => {
    const tag = value.trim();
    return tag === "*" || tag.replace(/^W\//, "") === expected;
  }) ?? false;
}

const pendingRevision=new WeakMap<RevisionQuery,Promise<{rows:Array<{revision:unknown}>}>>();
const readPublisherRevision = "SELECT revision::text FROM contentflow_jobs.publisher_state WHERE singleton";

/** Keep ordinary cache invalidation while sharing scheduled-publish revisions across hosted instances. */
export async function publicContentCacheVersion(
  localVersion: number,
  queryRevision: RevisionQuery,
  hostedDatabase = process.env.CONTENTFLOW_USE_HOSTED_DATABASE === "true" || process.env.CONTENTFLOW_NEON_DATABASE_URL !== undefined
): Promise<string> {
  const version = String(localVersion);
  if (!hostedDatabase) return version;

  try {
    // Coalesce only overlapping reads, never retain a published revision beyond the active promise.
    let pending=pendingRevision.get(queryRevision);
    if(!pending){
      pending=Promise.resolve().then(()=>queryRevision(readPublisherRevision)).finally(()=>{pendingRevision.delete(queryRevision)});
      pendingRevision.set(queryRevision,pending);
    }
    const { rows } = await pending;
    const revision = rows[0]?.revision;
    return typeof revision === "string" && /^(0|[1-9]\d{0,18})$/.test(revision)
      ? version + ":pub" + revision
      : version;
  } catch {
    // Older hosted installations or temporary database errors keep the previous cache behavior.
    return version;
  }
}
