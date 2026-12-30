import { env } from "../config/env.js";
import { cache } from "../cache/redis.js";

export async function invalidateNextCache(payload: { scope: "global" | "post" | "page" | "settings" | "media"; slug?: string }): Promise<boolean> {
  try {
    const response = await fetch(`${env.NEXT_PUBLIC_SITE_URL}/api/revalidate`, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json", "x-revalidate-secret": env.REVALIDATE_SECRET },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3500)
    });
    if (!response.ok) {
      if (env.NODE_ENV !== "test") console.warn("[revalidate] Frontend refresh rejected", { scope: payload.scope, status: response.status });
      return false;
    }
    return true;
  } catch (error) {
    // The frontend also revalidates these caches on its normal interval.
    const reason = error instanceof Error && error.name === "TimeoutError" ? "timeout" : "request_failed";
    if (env.NODE_ENV !== "test") console.warn("[revalidate] Frontend refresh failed", { scope: payload.scope, reason });
    return false;
  }
}

export async function refreshPublicContent(slug?: string) {
  await cache.bumpVersion();
  await invalidateNextCache(slug ? { scope: "post", slug } : { scope: "global" });
}
