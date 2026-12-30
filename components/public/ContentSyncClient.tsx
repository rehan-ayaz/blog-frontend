"use client";

import { startTransition, useEffect } from "react";
import { useRouter } from "next/navigation";
import { fetchPostSnapshot, type PostSnapshot } from "@/lib/public-content-sync";
import { browserApiOrigin } from "@/lib/public-api-origin";

const DB_NAME = "contentflow-cache";
const STORE_NAME = "manifest";
const SNAPSHOT_KEY = "public_posts_v2";
const SYNC_INTERVAL_MS = 60_000;

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) req.result.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readSnapshot(): Promise<PostSnapshot | null> {
  const db = await openCacheDb();
  try {
    return await new Promise<PostSnapshot | null>((resolve, reject) => {
      const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(SNAPSHOT_KEY);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function writeSnapshot(snapshot: PostSnapshot): Promise<void> {
  const db = await openCacheDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(SNAPSHOT_KEY);
      req.onsuccess = () => {
        const previous: PostSnapshot | undefined = req.result;
        if (!previous || previous.checkedAt <= snapshot.checkedAt) store.put({ ...snapshot, payload: { items: [] } }, SNAPSHOT_KEY);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export function ContentSyncClient() {
  const router = useRouter();
  useEffect(() => {
    const hasStorage = "indexedDB" in window;
    let stopped = false;
    let active: AbortController | null = null;
    let current: PostSnapshot | null = null;
    let loaded = false;
    let nextCheck = 0;

    async function syncInBackground() {
      if (stopped || active || !navigator.onLine || document.visibilityState !== "visible" || Date.now() < nextCheck) return;
      nextCheck = Date.now() + 3000;
      const controller = new AbortController();
      active = controller;
      const timeout = window.setTimeout(() => controller.abort(), 8000);
      try {
        if (!loaded) {
          if (hasStorage) {
            try { current = await readSnapshot(); } catch { /* storage may be unavailable */ }
          }
          loaded = true;
        }
        const api = browserApiOrigin();
        const next = await fetchPostSnapshot(api, current, controller.signal);
        if (!next || stopped || controller.signal.aborted) return;
        const updated = current !== null && current.revision !== next.revision;
        current = next;
        if (updated) startTransition(() => router.refresh());
        if (hasStorage) {
          try { await writeSnapshot(next); } catch { /* keep the in-memory snapshot */ }
        }
      } catch {
        // Public content still renders on the server; the next check retries.
      } finally {
        window.clearTimeout(timeout);
        active = null;
      }
    }

    const verify = () => { void syncInBackground(); };
    const first = window.setTimeout(verify, 800);
    const interval = window.setInterval(verify, SYNC_INTERVAL_MS);
    window.addEventListener("online", verify);
    window.addEventListener("focus", verify);
    document.addEventListener("visibilitychange", verify);
    return () => {
      stopped = true;
      active?.abort();
      window.clearTimeout(first);
      window.clearInterval(interval);
      window.removeEventListener("online", verify);
      window.removeEventListener("focus", verify);
      document.removeEventListener("visibilitychange", verify);
    };
  }, [router]);

  return null;
}
