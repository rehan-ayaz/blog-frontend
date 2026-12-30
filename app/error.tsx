"use client";

import { useChunkRecovery } from "@/lib/use-chunk-recovery";

export default function AppError({
  error,
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const chunkError = useChunkRecovery(error);
  return (
    <div style={{ maxWidth: 560, margin: "48px auto", background: "#fff", padding: 28, borderRadius: 12, border: "1px solid #e2e8f0", fontFamily: "system-ui, sans-serif" }}>
      <meta name="robots" content="noindex, nofollow" />
      <h2 style={{ marginTop: 0 }}>Page Error</h2>
      <p style={{ color: "#475569", fontSize: 14 }}>
        {chunkError ? "Some page files could not load. Reload this view to fetch the current version." : error?.message || "Unable to load this view right now."}
      </p>
      <div style={{ display: "flex", gap: 10, marginTop: 20 }}>
        <button
          type="button"
          onClick={() => chunkError ? window.location.reload() : reset()}
          style={{ padding: "8px 16px", borderRadius: 8, border: 0, background: "#4f46e5", color: "#fff", cursor: "pointer", fontWeight: 600 }}
        >
          Reload View
        </button>
        {/* Hard navigation deliberately recovers from a broken client route. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a
          href="/admin"
          style={{ padding: "8px 16px", borderRadius: 8, border: "1px solid #cbd5e1", color: "#0f172a", textDecoration: "none", fontWeight: 600 }}
        >
          Dashboard
        </a>
      </div>
    </div>
  );
}
