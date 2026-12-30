"use client";

import { useEffect } from "react";
import { canAutoReloadChunk, isChunkLoadError, reserveChunkReload } from "./chunk-recovery";

/** Never retry writes, touch auth, clear storage, or reload editor routes
 * automatically. A fresh document is needed to discard a stale chunk loader. */
export function useChunkRecovery(error: unknown) {
  const chunkError = isChunkLoadError(error);
  useEffect(() => {
    if (!chunkError || navigator.onLine === false || !canAutoReloadChunk(window.location.pathname, window.location.search)) return;
    try {
      if (reserveChunkReload(window.sessionStorage, Date.now())) window.location.reload();
    } catch { /* browser privacy storage may be unavailable; manual retry remains */ }
  }, [chunkError]);
  return chunkError;
}