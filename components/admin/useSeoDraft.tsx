"use client";

import { useEffect, useRef, useState } from "react";
import type { SeoEditorOptions } from "@/backend/src/seo-editor-options";

export type SeoDraft = {
  slug: string;
  slugTouched: boolean;
  metaTitle: string;
  metaDescription: string;
  focusKeyword: string;
  secondaryKeywords: string;
  robotsMeta: string;
  ogTitle: string;
  ogDescription: string;
  ogImage: string;
  schemaType: string;
  customSchema: string;
  canonicalUrl?: string;
  twitterCard?: string;
  options: SeoEditorOptions;
};

type Recovery = { key: string; draft: SeoDraft };

export function useSeoDraft(id: string | null, draft: SeoDraft, restore: (draft: SeoDraft) => void) {
  const key = id ? "cf_seo_draft_" + id : null;
  const snapshot = JSON.stringify(draft);
  const baseline = useRef<{ key: string; snapshot: string } | null>(null);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const [savedRevision, setSavedRevision] = useState(0);
  const pending = recovery?.key === key ? recovery : null;

  useEffect(() => {
    if (!key) {
      baseline.current = null;
      return;
    }
    if (baseline.current?.key !== key) {
      baseline.current = { key, snapshot };
      setRecovery(null);
      try {
        const raw = sessionStorage.getItem(key);
        if (!raw || raw.length > 100_000) return;
        const saved = JSON.parse(raw);
        if (saved.baseline === snapshot && saved.snapshot !== snapshot && typeof saved.snapshot === "string") {
          const candidate = JSON.parse(saved.snapshot);
          if (candidate && Object.keys(draftKeys).every(field =>
            typeof candidate[field] === typeof draftKeys[field as keyof typeof draftKeys]) &&
            candidate.options && !Array.isArray(candidate.options)) {
            setRecovery({ key, draft: candidate });
          }
        }
      } catch {
        // The editor remains usable if browser storage is disabled or corrupted.
      }
      return;
    }
    if (pending) return;
    const original = baseline.current.snapshot;
    function persist() {
      if (baseline.current?.key !== key || baseline.current.snapshot !== original) return;
      try {
        if (snapshot === original) sessionStorage.removeItem(key!);
        else sessionStorage.setItem(key!, JSON.stringify({ baseline: original, snapshot }));
      } catch {
        // Browser storage is optional.
      }
    }
    const timer = window.setTimeout(persist, 750);
    window.addEventListener("pagehide", persist);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", persist);
    };
  }, [key, snapshot, pending, savedRevision]);

  return {
    pending: !!pending,
    restore() {
      if (!pending) return;
      restore(pending.draft);
      setRecovery(null);
    },
    discard() {
      try { if (key) sessionStorage.removeItem(key); } catch {}
      setRecovery(null);
    },
    saved() {
      if (key) {
        baseline.current = { key, snapshot };
        try { sessionStorage.removeItem(key); } catch {}
      }
      setRecovery(null);
      setSavedRevision(value => value + 1);
    },
  };
}

const draftKeys = {
  slug: "", slugTouched: false, metaTitle: "", metaDescription: "", focusKeyword: "", secondaryKeywords: "",
  robotsMeta: "", ogTitle: "", ogDescription: "", ogImage: "", schemaType: "", customSchema: "", options: {},
};

export function SeoDraftRecovery({ draft }: { draft: ReturnType<typeof useSeoDraft> }) {
  if (!draft.pending) return null;
  return <div className="cf-field">
    <span className="cf-field-hint">Unsaved SEO edits are available in this tab.</span>
    <div className="cf-actions">
      <button type="button" className="cf-button cf-button-small" onClick={draft.restore}>Restore SEO Draft</button>
      <button type="button" className="cf-button cf-button-small" onClick={draft.discard}>Discard SEO Draft</button>
    </div>
  </div>;
}
