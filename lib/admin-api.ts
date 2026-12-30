const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

// The browser must authenticate against the same host that serves the admin
// dashboard. Cross-origin API cookies never reach Next's /admin layout.
export function adminApiOrigin() {
  return typeof window !== "undefined" ? "" : API_URL;
}

class AdminRequestError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}
let refreshInFlight: Promise<boolean> | undefined;
const authLockName = "contentflow-session-refresh";

async function hasAccessSession(origin: string): Promise<boolean> {
  return fetch(origin + "/api/auth/me", { method:"GET", credentials:"include", cache:"no-store" })
    .then(res => res.ok).catch(() => false);
}

async function rotateSession(origin: string): Promise<boolean> {
  try {
    const result = await fetch(origin + "/api/auth/refresh", { method:"POST", credentials:"include", cache:"no-store", headers:{"X-ContentFlow-CSRF":"1"} });
    if (result.ok) return true;
    if (result.status === 401 && typeof window !== "undefined") {
      // A browser without working Web Locks may have raced another tab. The
      // atomic server rotation leaves the winning cookies alone. Check access
      // again after a short delay before deciding this session has expired.
      await new Promise<void>(resolve => setTimeout(resolve, 200));
      return hasAccessSession(origin);
    }
    return false;
  } catch { return false; }
}

async function refreshWithBrowserLock(origin: string): Promise<boolean> {
  // Web Locks coordinate separate admin tabs on the same host. After acquiring
  // the lock, a fresh access check avoids unnecessary additional rotations.
  try {
    if (typeof window !== "undefined" && typeof navigator !== "undefined" && navigator.locks?.request) {
      return await navigator.locks.request(authLockName, async () => {
        if (await hasAccessSession(origin)) return true;
        return rotateSession(origin);
      });
    }
  } catch {
    // Browsers with disabled/unavailable Web Locks retain the server's
    // concurrency-safe rotation and retry check.
  }
  return rotateSession(origin);
}

function refreshSession(origin: string) {
  if (!refreshInFlight) {
    refreshInFlight = refreshWithBrowserLock(origin)
      .finally(() => { refreshInFlight = undefined; });
  }
  return refreshInFlight;
}

export async function adminFetchResponse(path: string, init?: RequestInit, options?: { sameOrigin?: boolean }): Promise<Response> {
  const origin = options?.sameOrigin ? "" : adminApiOrigin();
  const request = () => fetch(origin + path, {
    ...init,
    credentials: "include",
    cache: "no-store",
    headers: {
      ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(!["GET", "HEAD", "OPTIONS"].includes((init?.method ?? "GET").toUpperCase()) ? { "X-ContentFlow-CSRF": "1" } : {}),
      ...(init?.headers || {})
    }
  });
  let res = await request().catch(async (error: unknown) => {
    if (path !== "/api/auth/me" || (init?.method ?? "GET").toUpperCase() !== "GET" || !(error instanceof TypeError) || init?.signal?.aborted) throw error;
    await new Promise<void>((resolve) => setTimeout(resolve, 500));
    return request();
  });

  if (res.status === 401 && path !== "/api/auth/refresh" && path !== "/api/auth/login") {
    if (await refreshSession(origin)) res = await request();
    if (res.status === 401) {
      if (typeof window !== "undefined") window.location.href = "/cf-panel";
      throw new Error("Session expired");
    }
  }
  return res;
}

export async function adminFetch<T>(path: string, init?: RequestInit, options?: { sameOrigin?: boolean }): Promise<T> {
  const res = await adminFetchResponse(path, init, options);
  const data = (await res.json()) as T & { error?: string; code?: string };
  if (!res.ok) throw new AdminRequestError(data.error || `Request failed (${res.status})`, data.code);
  return data;
}
