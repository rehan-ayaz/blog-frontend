"use client";

import { useEffect, useReducer, useState } from "react";

export async function smtpAdminRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const request = () => fetch(path, {
    ...init, credentials: "same-origin", redirect: "error", cache: "no-store",
    headers: { ...(init?.body === undefined ? {} : { "Content-Type": "application/json" }) }
  });
  let response = await request();
  if (response.status === 401) {
    const refreshed = await fetch("/api/auth/refresh", {
      method: "POST", credentials: "same-origin", redirect: "error", cache: "no-store"
    });
    if (refreshed.ok) response = await request();
    if (response.status === 401) {
      window.location.assign("/cf-panel");
      throw new Error("Session expired.");
    }
  }
  if (!response.ok) throw new Error("Could not load or change these email settings.");
  return response.json() as Promise<T>;
}

export function useSmtpAdminResource<T>(path: string) {
  const [attempt, reload] = useReducer((n: number) => n + 1, 0);
  const [result, setResult] = useState<{ attempt: number; data?: T; error?: string }>();
  useEffect(() => {
    const abort = new AbortController();
    void smtpAdminRequest<T>(path, { signal: abort.signal }).then(
      (data) => { if (!abort.signal.aborted) setResult({ attempt, data }); },
      () => { if (!abort.signal.aborted) setResult({ attempt, error: "Could not load these email settings." }); }
    );
    return () => abort.abort();
  }, [attempt, path]);
  const current = result?.attempt === attempt ? result : undefined;
  return { data: current?.data, error: current?.error, loading: !current, reload };
}
