"use client";

import { useEffect, useReducer, useState } from "react";
import { adminFetch } from "@/lib/admin-api";

export function useAdminResource<T>(path: string) {
  const [attempt, reload] = useReducer((revision: number) => revision + 1, 0);
  const key = `${attempt}:${path}`;
  const [result, setResult] = useState<{ key: string; data?: T; error?: string }>();
  const current = result?.key === key ? result : undefined;

  useEffect(() => {
    let active = true;
    void adminFetch<T>(path).then(
      (data) => { if (active) setResult({ key, data }); },
      (error: unknown) => {
        if (active) {
          setResult({ key, error: error instanceof Error ? error.message : "The request failed." });
        }
      }
    );
    return () => { active = false; };
  }, [path, key]);

  return { data: current?.data, error: current?.error, loading: !current, reload };
}
