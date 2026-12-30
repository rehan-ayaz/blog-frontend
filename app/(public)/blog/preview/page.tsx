"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { sanitizeRichContent } from "@/lib/sanitize-content";

interface PreviewPayload {
  title?: string;
  excerpt?: string;
  content_html?: string;
  featured_image?: string;
  reading_time?: number;
  category_name?: string;
  author_name?: string;
  status?: string;
  tags?: string[];
}

export default function BlogPreviewPage() {
  const [data, setData] = useState<PreviewPayload | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("cf_post_preview");
      if (raw) {
        setData(JSON.parse(raw) as PreviewPayload);
      }
    } catch {
      setData(null);
    }
  }, []);

  if (!data) {
    return (
      <section className="main-content mt-3">
        <div className="container-xl">
          <div className="padding-30 rounded bordered text-center" style={{ maxWidth: 640, margin: "40px auto" }}>
            <h2 className="mt-0 mb-2">No Preview Data Found</h2>
            <p className="text-muted mb-4">
              Click <strong>Preview</strong> from the Post Editor to open a live preview of your draft or unsaved article in this tab.
            </p>
            <Link href="/blog" className="btn btn-default">
              Browse Published Articles
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const cleanContent = sanitizeRichContent(data.content_html || "<p></p>");

  return (
    <section className="main-content mt-3">
      <div className="container-xl">
        <div className="alert alert-warning d-flex justify-content-between align-items-center mb-4">
          <span>
            <strong>Preview Mode</strong> ({data.status || "draft"}) — Unsaved and draft changes are visible only in this browser.
          </span>
          <Link href="/admin/posts" className="btn btn-sm btn-outline-secondary">
            Back to Admin
          </Link>
        </div>

        <nav aria-label="breadcrumb">
          <ol className="breadcrumb">
            <li className="breadcrumb-item"><Link href="/">Home</Link></li>
            {data.category_name ? <li className="breadcrumb-item">{data.category_name}</li> : null}
            <li className="breadcrumb-item active" aria-current="page">{data.title || "Untitled Post"}</li>
          </ol>
        </nav>

        <div className="row gy-4">
          <div className="col-lg-10 mx-auto">
            <article className="post post-single">
              <div className="post-header">
                <h1 className="title mt-0 mb-3">{data.title || "Untitled Post"}</h1>
                <ul className="meta list-inline mb-0">
                  <li className="list-inline-item">{data.author_name || "ContentFlow Editorial"}</li>
                  {data.category_name ? <li className="list-inline-item">{data.category_name}</li> : null}
                  <li className="list-inline-item">{data.reading_time || 4} min read</li>
                </ul>
              </div>

              {data.featured_image ? (
                <div className="featured-image">
                  <img
                    src={data.featured_image}
                    alt={data.title || "Featured image"}
                    style={{ width: "100%", height: "auto", borderRadius: 10 }}
                  />
                </div>
              ) : null}

              {data.excerpt ? (
                <div className="contentflow-article-summary padding-30 rounded bordered mb-4">
                  <strong className="contentflow-article-summary__title">Quick Summary</strong>
                  <p className="contentflow-article-summary__text">{data.excerpt}</p>
                </div>
              ) : null}

              <div
                className="post-content clearfix"
                dangerouslySetInnerHTML={{ __html: cleanContent }}
              />

              {data.tags && data.tags.length > 0 ? (
                <div className="mt-4 pt-3 border-top d-flex flex-wrap align-items-center gap-2">
                  <span className="text-muted" style={{ fontSize: 13, fontWeight: 600 }}>Tags:</span>
                  {data.tags.map((t, i) => (
                    <span key={i} className="tag">#{t}</span>
                  ))}
                </div>
              ) : null}
            </article>
          </div>
        </div>
      </div>
    </section>
  );
}
