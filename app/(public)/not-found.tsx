"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { browserApiOrigin } from "@/lib/public-api-origin";
import styles from "./not-found.module.css";


export default function PublicNotFoundPage() {
  const pathname = usePathname();
  useEffect(() => {
    if (!pathname) return;
    void fetch(`${browserApiOrigin()}/api/public/404-log`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: pathname, referrer: document.referrer || "" })
    }).catch(() => {});
  }, [pathname]);

  return (
    <>
      <section className="page-header">
        <div className="container-xl">
          <div className="text-center">
            <h1 className="mt-0 mb-2">404 — Page Not Found</h1>
            <nav aria-label="breadcrumb">
              <ol className="breadcrumb justify-content-center mb-0">
                <li className="breadcrumb-item">
                  <Link href="/">Home</Link>
                </li>
                <li className="breadcrumb-item active" aria-current="page">
                  404
                </li>
              </ol>
            </nav>
          </div>
        </div>
      </section>

      <section className="main-content">
        <div className="container-xl">
          <div className={styles.panel}>
            <h2 className="mt-0 mb-3">Oops! That page cannot be found.</h2>
            <p className={styles.description}>
              The article or page you are looking for may have been moved, renamed, or unpublished.
            </p>
            <div className={styles.actions}>
              <Link href="/" className={[styles.action, styles.primary].join(" ")}>
                Back to Home
              </Link>
              <Link href="/blog" className={[styles.action, styles.secondary].join(" ")}>
                Browse All Articles
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
