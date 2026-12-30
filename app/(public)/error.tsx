"use client";

import Link from "next/link";
import { useChunkRecovery } from "@/lib/use-chunk-recovery";
import styles from "./not-found.module.css";

export default function PublicContentError({ error }: { error: Error & { digest?: string } }) {
  const chunkError = useChunkRecovery(error);
  return (
    <section className="main-content">
      <div className="container-xl">
        <div className={styles.panel} role="alert">
          <h1 className="mt-0 mb-3">Content temporarily unavailable</h1>
          <p className={styles.description}>
            {chunkError ? "Some page files could not load. Try again to fetch the current version." : "We cannot load this content right now. Please try again shortly."}
          </p>
          <div className={styles.actions}>
            <button
              type="button"
              className={[styles.action, styles.primary].join(" ")}
              onClick={() => window.location.reload()}
            >
              Try Again
            </button>
            <Link href="/" className={[styles.action, styles.secondary].join(" ")}>
              Back to Home
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
