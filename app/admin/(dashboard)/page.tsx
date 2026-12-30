"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { adminFetch } from "@/lib/admin-api";

interface OverviewData {
  kpis: {
    posts: { total: number; published: number; drafts: number; scheduled: number };
    pages: number;
    categories: number;
    tags: number;
    users: number;
    comments: { total: number; pending: number };
    subscribers: number;
    media: number;
    cacheVersion: number;
    redisConnected: boolean;
  };
  recentPosts: Array<{
    id: number;
    title: string;
    slug: string;
    status: string;
    views_count?: number;
    category_name: string | null;
    updated_at: string;
  }>;
  mostViewedPosts?: Array<{
    id: number;
    title: string;
    slug: string;
    views_count: number;
    category_name: string | null;
  }>;
  recentActivity?: Array<{
    id: number;
    action: string;
    entity_type: string;
    entity_id: string;
    user_name: string | null;
    created_at: string;
  }>;
}

const numberFormat = new Intl.NumberFormat();
const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

const shortcuts = [
  { label: "New post", icon: "plus", href: "/admin/post-editor" },
  { label: "Page library", icon: "website", href: "/admin/pages" },
  { label: "Form builder", icon: "zap", href: "/admin/forms" },
  { label: "Media library", icon: "media", href: "/admin/media" },
  { label: "Categories", icon: "tag", href: "/admin/categories" },
  { label: "Pending comments", icon: "engagement", href: "/admin/comments?status=pending" }
];

export default function AdminDashboardPage() {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [cacheFeedback, setCacheFeedback] = useState<{ text: string; error?: boolean }>();
  const [clearing, setClearing] = useState(false);

  async function load() {
    setLoading(true);
    setLoadError("");
    try {
      setData(await adminFetch<OverviewData>("/api/admin/overview"));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load the dashboard.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function handleClearGlobalCache() {
    setClearing(true);
    setCacheFeedback(undefined);
    try {
      const res = await adminFetch<{ cacheVersion: number }>("/api/admin/cache/clear", {
        method: "POST",
        body: JSON.stringify({ scope: "global" })
      });
      setCacheFeedback({ text: 'Site cache cleared (v' + res.cacheVersion + ').' });
      await load();
    } catch (err) {
      setCacheFeedback({ text: err instanceof Error ? err.message : "Failed to clear the site cache.", error: true });
    } finally {
      setClearing(false);
    }
  }

  const kpis = data?.kpis;
  const posts = kpis?.posts;
  const stats = [
    {
      label: "Published posts", icon: "content", tone: "violet", href: "/admin/posts?status=published",
      value: posts && numberFormat.format(posts.published),
      detail: posts ? 'of ' + numberFormat.format(posts.total) + ' total posts' : "Total published"
    },
    {
      label: "Drafts", icon: "edit", tone: "amber", href: "/admin/posts?status=draft",
      value: posts && numberFormat.format(posts.drafts),
      detail: "Posts in progress"
    },
    {
      label: "Scheduled", icon: "calendar", tone: "teal", href: "/admin/posts?status=scheduled",
      value: posts && numberFormat.format(posts.scheduled),
      detail: "Queued for publishing"
    },
    {
      label: "Total pages", icon: "website", tone: "blue", href: "/admin/pages",
      value: kpis && numberFormat.format(kpis.pages),
      detail: "Website & CMS pages"
    },
    {
      label: "Categories & Tags", icon: "tag", tone: "violet", href: "/admin/categories",
      value: kpis && `${numberFormat.format(kpis.categories)} / ${numberFormat.format(kpis.tags)}`,
      detail: "Topics & labels"
    },
    {
      label: "Users & Authors", icon: "people", tone: "amber", href: "/admin/users",
      value: kpis && numberFormat.format(kpis.users),
      detail: "Team & subscribers"
    },
    {
      label: "Pending comments", icon: "engagement", tone: "teal", href: "/admin/comments?status=pending",
      value: kpis && numberFormat.format(kpis.comments.pending),
      detail: kpis ? numberFormat.format(kpis.comments.total) + " total comments" : "Awaiting moderation"
    },
    {
      label: "Media Files", icon: "media", tone: "blue", href: "/admin/media",
      value: kpis && numberFormat.format(kpis.media),
      detail: "Total media files"
    }
  ];

  const publishing = [
    { label: "Published", value: posts?.published, tone: "published" },
    { label: "Drafts", value: posts?.drafts, tone: "draft" },
    { label: "Scheduled", value: posts?.scheduled, tone: "scheduled" },
    { label: "Other", value: posts && Math.max(0, posts.total - posts.published - posts.drafts - posts.scheduled), tone: "other" }
  ].filter((item) => item.tone !== "other" || Boolean(item.value));

  return (
    <div className="cf-dashboard">
      <section className="cf-hero" aria-labelledby="cf-dashboard-title">
        <div className="cf-hero-copy">
          <h1 id="cf-dashboard-title">Dashboard</h1>
          <p>Review posts, comments and publishing activity.</p>
        </div>
        <div className="cf-hero-actions">
          <button type="button" className="cf-button cf-button-on-hero" onClick={handleClearGlobalCache} disabled={clearing || loading}>
            <AdminOutlineIcon name="refresh" size={17} className={clearing ? "cf-spinning" : undefined} />
            {clearing ? "Clearing cache…" : "Clear Site Cache"}
          </button>
          <Link href="/admin/post-editor" className="cf-button cf-button-light">
            <AdminOutlineIcon name="plus" size={18} /> New Post
          </Link>
        </div>
      </section>

      {loadError && (
        <div className="cf-feedback cf-feedback-error" role="alert">
          <AdminOutlineIcon name="alert" size={19} />
          <span>Dashboard data could not be loaded. {loadError}</span>
          <button type="button" className="cf-button cf-button-small" onClick={load}>Retry</button>
        </div>
      )}
      {cacheFeedback && (
        <div className={'cf-feedback' + (cacheFeedback.error ? " cf-feedback-error" : "")} role={cacheFeedback.error ? "alert" : "status"}>
          <AdminOutlineIcon name={cacheFeedback.error ? "alert" : "check"} size={19} /> {cacheFeedback.text}
        </div>
      )}

      <section className="cf-metrics" aria-label="Dashboard metrics" aria-busy={loading}>
        {stats.map(({ label, icon, tone, href, value, detail }) => (
          <Link key={label} href={href} className="cf-metric" data-tone={tone}>
            <span className="cf-metric-top">
              <span className="cf-metric-icon"><AdminOutlineIcon name={icon} size={20} /></span>
              <AdminOutlineIcon name="arrow-right" size={16} className="cf-metric-arrow" />
            </span>
            <span className="cf-metric-label">{label}</span>
            <strong className="cf-metric-value">{value ?? "—"}</strong>
            <span className="cf-metric-detail">{detail}</span>
          </Link>
        ))}
      </section>

      <div className="cf-dashboard-grid">
        <section className="cf-panel cf-recent" aria-labelledby="cf-recent-title" aria-busy={loading}>
          <header className="cf-panel-header">
            <div>
              <h2 id="cf-recent-title">Recent Posts</h2>
              <p>Most recently updated posts</p>
            </div>
            <Link href="/admin/posts" className="cf-button cf-button-small">
              View All Posts <AdminOutlineIcon name="arrow-right" size={15} />
            </Link>
          </header>

          {data?.recentPosts.length ? (
            <table className="cf-data-table cf-recent-table" aria-labelledby="cf-recent-title" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader">Post</th>
                  <th scope="col" role="columnheader">Status</th>
                  <th scope="col" role="columnheader">Updated</th>
                  <th scope="col" role="columnheader" className="cf-row-actions-col" data-layout="actions">Actions</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {data.recentPosts.map((post) => {
                  const editor = "/admin/post-editor?id=" + post.id;
                  const updated = new Date(post.updated_at);
                  return (
                    <tr key={post.id} role="row">
                      <td className="cf-post-cell" data-layout="wide" role="cell">
                        <div className="cf-post">
                          <span className="cf-post-icon"><AdminOutlineIcon name="content" size={17} /></span>
                          <div>
                            <Link href={editor} className="cf-post-title">{post.title}</Link>
                            <span className="cf-post-category">{post.category_name || "Uncategorized"}</span>
                          </div>
                        </div>
                      </td>
                      <td className="cf-status-cell" data-label="Status" role="cell"><span className="cf-badge" data-status={post.status}>{post.status === "pending" ? "Pending review" : post.status}</span></td>
                      <td className="cf-updated-cell" data-label="Updated" role="cell"><time dateTime={post.updated_at}>{dateFormat.format(updated)}</time></td>
                      <td className="cf-actions-cell" data-layout="actions" role="cell">
                        <div className="cf-row-actions">
                          <Link href={editor} className="cf-control cf-icon-button" title="Edit post" aria-label={'Edit ' + post.title}>
                            <AdminOutlineIcon name="edit" size={16} />
                          </Link>
                          {post.status === "published" && (
                            <a href={'/blog/' + encodeURIComponent(post.slug)} target="_blank" rel="noopener noreferrer" className="cf-control cf-icon-button" title="View published post in a new tab" aria-label={'View published post ' + post.title + ' (opens in a new tab)'}>
                              <AdminOutlineIcon name="external" size={16} />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="cf-recent-state" role="status">
              <span className="cf-post-icon"><AdminOutlineIcon name={loadError ? "alert" : "content"} size={23} /></span>
              <strong>{loading ? "Loading recent posts…" : loadError ? "Recent posts unavailable" : "No posts yet"}</strong>
              {!loading && !loadError && <p>Create a post to see it here.</p>}
            </div>
          )}
        </section>

        <div className="cf-dashboard-secondary">
          <section className="cf-panel cf-publishing" aria-labelledby="cf-publishing-title" aria-busy={loading}>
            <header className="cf-panel-header">
              <div>
                <h2 id="cf-publishing-title">Publishing Status</h2>
                <p>{posts ? numberFormat.format(posts.total) + (posts.total === 1 ? " post in total" : " posts in total") : "Post counts by status"}</p>
              </div>
              <span className="cf-panel-icon"><AdminOutlineIcon name="publishing" size={19} /></span>
            </header>
            <div className="cf-publishing-content">
              <div className="cf-publishing-bar" aria-hidden="true">
                {publishing.map(({ value, tone }) => value ? <span key={tone} data-tone={tone} style={{ flexGrow: value }} /> : null)}
              </div>
              <dl className="cf-publishing-legend">
                {publishing.map(({ label, tone, value }) => (
                  <div key={tone}>
                    <dt><span data-tone={tone} className="cf-legend-dot" />{label}</dt>
                    <dd>{value === undefined ? "—" : numberFormat.format(value)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>

          <section className="cf-panel cf-shortcuts" aria-labelledby="cf-shortcuts-title">
            <header className="cf-panel-header"><h2 id="cf-shortcuts-title">Quick Actions</h2></header>
            <ul>
              {shortcuts.map(({ label, href, icon }) => (
                <li key={href}>
                  <Link href={href}>
                    <span className="cf-shortcut-icon"><AdminOutlineIcon name={icon} size={17} /></span>
                    <span>{label}</span>
                    <AdminOutlineIcon name="chevron-right" size={15} className="cf-shortcut-arrow" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <section className="cf-panel cf-shortcuts" aria-labelledby="cf-most-viewed-title">
            <header className="cf-panel-header"><h2 id="cf-most-viewed-title">Most Viewed Posts</h2></header>
            {data?.mostViewedPosts?.length ? (
              <ul>
                {data.mostViewedPosts.map((mp) => (
                  <li key={mp.id}>
                    <Link href={`/admin/post-editor?id=${mp.id}`}>
                      <span className="cf-shortcut-icon"><AdminOutlineIcon name="analytics" size={16} /></span>
                      <span>{mp.title}</span>
                      <span className="cf-muted" style={{ marginLeft: "auto", fontSize: 12 }}>{mp.views_count} views</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="cf-panel-body cf-muted" style={{ margin: 0 }}>No post views recorded yet.</p>
            )}
          </section>

          <section className="cf-panel cf-shortcuts" aria-labelledby="cf-activity-title">
            <header className="cf-panel-header"><h2 id="cf-activity-title">Recent Activity</h2></header>
            {data?.recentActivity?.length ? (
              <ul>
                {data.recentActivity.map((act) => (
                  <li key={act.id} style={{ padding: "10px var(--cf-panel-pad)", borderTop: "1px solid var(--cf-border)", fontSize: 12.5 }}>
                    <strong>{act.user_name || "System"}</strong> — {act.action.replace(/\./g, " ")} ({act.entity_type} #{act.entity_id})
                  </li>
                ))}
              </ul>
            ) : (
              <p className="cf-panel-body cf-muted" style={{ margin: 0 }}>No recent activity logged.</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
