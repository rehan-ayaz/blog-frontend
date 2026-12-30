"use client";


import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminImageUploadField } from "@/components/admin/AdminImageUploadField";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, type AdminMessage } from "@/components/admin/AdminPage";
import { ContentFaqFields, ContentSchemaFields } from "@/components/admin/ContentSchemaFields";
import { AdminSeoReport } from "@/components/admin/AdminSeoReport";
import { AdminRichEditor } from "@/components/admin/AdminRichEditor";
import { AdminSlugField } from "@/components/admin/AdminSlugField";
import { toPostSlug as toSlug } from "@/backend/src/post-slug";
import { useAdminRole } from "@/components/admin/AdminShell";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";
import { analyzeSeo, buildPostJsonLd } from "@/lib/seo";
import { hasActiveSeoRedirect, seoPublicPath, type SeoRedirect } from "@/backend/src/seo-analysis";
import { ContentSeoFields } from "@/components/admin/ContentSeoFields";
import { SeoDraftRecovery, useSeoDraft } from "@/components/admin/useSeoDraft";
import { canonicalUrlInput, readSeoEditorOptions, seoEditorOptionsInput, type SeoEditorOptions } from "@/backend/src/seo-editor-options";
import type { CategoryItem, FaqItem, PostDetail, PublicSettings } from "@/lib/types";
import { readSchemaSettings, customSchemaProblem } from "@/backend/src/seo-schema";

type EditablePost = Pick<PostDetail,
  "title" | "slug" | "excerpt" | "content_html" | "featured_image" | "featured_image_alt" | "is_featured" | "is_editors_pick" | "is_trending" |
  "meta_title" | "meta_description" | "canonical_url" | "faqs" | "post_format" | "reading_time" | "show_toc" |
  "focus_keyword" | "secondary_keywords" | "robots_meta" | "og_title" | "og_description" | "og_image" | "twitter_card" |
  "schema_type" | "custom_schema_json" | "comments_enabled" | "seo_options" |
  "published_at" | "updated_at"
> & { status: string; category_id: number | null; author_id?: number | null; tags?: string[] };

interface RevisionItem {
  id: number;
  author_name: string;
  title: string;
  excerpt: string;
  content_html: string;
  created_at: string;
}

interface AuthorOption {
  id: number;
  name: string;
  role: string;
}

const defaultImage = "/images/posts/featured-lg.jpg";

function BackToPosts() {
  return (
    <Link href="/admin/posts" className="cf-button">
      <AdminOutlineIcon name="arrow-left" size={17} /> All Posts
    </Link>
  );
}

export default function AdminPostEditorPage() {
  const editId = useSearchParams().get("id");
  return editId ? <LoadPost key={editId} editId={editId} /> : <NewPostEditor key="new" />;
}

function NewPostEditor() {
  return <PostEditor />;
}

function LoadPost({ editId }: { editId: string }) {
  const post = useAdminResource<{ post: EditablePost }>("/api/admin/posts/" + encodeURIComponent(editId));
  if (post.data?.post) return <PostEditor editId={editId} post={post.data.post} />;

  return (
    <div className="cf-workspace">
      <AdminPageHeader title="Edit Post" actions={<BackToPosts />} />
      <section className="cf-panel" aria-label="Post editor" aria-busy={post.loading}>
        <AdminResult {...post} empty="Post not found" icon="content">{null}</AdminResult>
      </section>
    </div>
  );
}

function PostEditor({ editId, post }: { editId?: string; post?: EditablePost }) {
  const router = useRouter();
  const categoryList = useAdminResource<{ items: CategoryItem[] }>("/api/categories");
  const categories = categoryList.data?.items ?? [];
  const role = useAdminRole();
  const limited = role === "author" || role === "contributor";
  const authorList = useAdminResource<{ items: AuthorOption[] }>("/api/admin/author-options");
  const authors = authorList.data?.items ?? [];
  const [title, setTitle] = useState(post?.title ?? "");
  const [slug, setSlug] = useState(post?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(Boolean(editId && post?.slug));
  const [excerpt, setExcerpt] = useState(post?.excerpt ?? "");
  const [contentHtml, setContentHtml] = useState(post?.content_html ?? "<p></p>");
  const [featuredImage, setFeaturedImage] = useState(post?.featured_image ?? "");
  const [liveCoverAlt, setLiveCoverAlt] = useState<{ url: string; alt: string }>();
  const [categoryId, setCategoryId] = useState<number | "">(post?.category_id ?? "");
  const [authorId, setAuthorId] = useState<number | "">(post?.author_id ?? "");
  const [tagsInput, setTagsInput] = useState((post?.tags ?? []).join(", "));
  const currentSchema = useAdminResource<{ settings: PublicSettings }>("/api/settings/public?view=current");
  const redirects=useAdminResource<{items:SeoRedirect[]}>("/api/admin/redirects");
  const [status, setStatus] = useState(post?.status ?? "draft");
  const [publishedAt, setPublishedAt] = useState(toLocalDateTimeInput(post?.published_at));
  const [readingTime, setReadingTime] = useState<number>(post?.reading_time ?? 4);
  const [showToc, setShowToc] = useState<boolean>(post?.show_toc ?? true);
  const [isFeatured, setIsFeatured] = useState(Boolean(post?.is_featured));
  const [isEditorsPick, setIsEditorsPick] = useState(Boolean(post?.is_editors_pick));
  const [isTrending, setIsTrending] = useState(Boolean(post?.is_trending));
  const [metaTitle, setMetaTitle] = useState(post?.meta_title ?? "");
  const [metaDescription, setMetaDescription] = useState(post?.meta_description ?? "");
  const [seoOptions, setSeoOptions] = useState(() => readSeoEditorOptions(post?.seo_options));
  const [canonicalUrl, setCanonicalUrl] = useState(post?.canonical_url ?? "");
  const [focusKeyword, setFocusKeyword] = useState(post?.focus_keyword ?? "");
  const [secondaryKeywords, setSecondaryKeywords] = useState(post?.secondary_keywords ?? "");
  const [robotsMeta, setRobotsMeta] = useState(post?.robots_meta ?? "index,follow");
  const [ogTitle, setOgTitle] = useState(post?.og_title ?? "");
  const [ogDescription, setOgDescription] = useState(post?.og_description ?? "");
  const [ogImage, setOgImage] = useState(post?.og_image ?? "");
  const [twitterCard, setTwitterCard] = useState(post?.twitter_card ?? "summary_large_image");
  const [schemaType, setSchemaType] = useState<NonNullable<PostDetail["schema_type"]>>(post?.schema_type ?? "Automatic");
  const [customSchemaJson, setCustomSchemaJson] = useState(post?.custom_schema_json ?? "");
  const [commentsEnabled, setCommentsEnabled] = useState<boolean>(post?.comments_enabled ?? true);
  const [faqs, setFaqs] = useState<FaqItem[]>(Array.isArray(post?.faqs) ? post.faqs : []);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<AdminMessage>();
  const seoDraft = useSeoDraft(`post-${editId ?? "new"}`, {
    slug, slugTouched, metaTitle, metaDescription, focusKeyword, secondaryKeywords, robotsMeta,
    ogTitle, ogDescription, ogImage, schemaType, customSchema: customSchemaJson, canonicalUrl, twitterCard, options: seoOptions,
  }, (draft) => {
    setSlug(draft.slug);
    setSlugTouched(draft.slugTouched);
    setMetaTitle(draft.metaTitle);
    setMetaDescription(draft.metaDescription);
    setFocusKeyword(draft.focusKeyword);
    setSecondaryKeywords(draft.secondaryKeywords);
    setRobotsMeta(draft.robotsMeta);
    setOgTitle(draft.ogTitle);
    setOgDescription(draft.ogDescription);
    setOgImage(draft.ogImage);
    setSchemaType(draft.schemaType as typeof schemaType);
    setCustomSchemaJson(draft.customSchema);
    setCanonicalUrl(draft.canonicalUrl ?? "");
    setTwitterCard(draft.twitterCard ?? "summary_large_image");
    setSeoOptions(draft.options);
  });
  const [compareRev, setCompareRev] = useState<RevisionItem | null>(null);

  function openPreviewInNewTab() {
    if (editId && status === "published" && (slug || title)) {
      window.open(`/blog/${encodeURIComponent(slug || toSlug(title))}`, "_blank", "noopener,noreferrer");
      return;
    }
    try {
      const catName = categories.find((c) => c.id === categoryId)?.name;
      const authorName = authors.find((a) => a.id === authorId)?.name;
      window.localStorage.setItem(
        "cf_post_preview",
        JSON.stringify({
          title,
          excerpt,
          content_html: contentHtml,
          featured_image: featuredImage || defaultImage,
          reading_time: readingTime,
          category_name: catName,
          author_name: authorName,
          status,
          tags: tagsInput.split(",").map((t) => t.trim()).filter(Boolean)
        })
      );
    } catch {
      // Preview storage is optional.
    }
    window.open("/blog/preview", "_blank", "noopener,noreferrer");
  }

  const [revisionsList, setRevisionsList] = useState<RevisionItem[]>([]);

  async function loadRevisions() {
    if (!editId) return;
    try {
      const res = await adminFetch<{ items: RevisionItem[] }>(`/api/admin/posts/${encodeURIComponent(editId)}/revisions`);
      setRevisionsList(res.items ?? []);
    } catch {
      // Revision history is nonblocking.
    }
  }

  useEffect(() => {
    void loadRevisions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId]);

  const schemaSettings = readSchemaSettings(currentSchema.data?.settings.schema_config);
  const effectiveCoverAlt = liveCoverAlt?.url === featuredImage ? liveCoverAlt.alt : featuredImage === post?.featured_image ? post?.featured_image_alt ?? undefined : undefined;
  const draftPostSchema = buildPostJsonLd({ ...post, title, slug: slug || toSlug(title), excerpt, content_html: contentHtml,
    status, seo_options: seoOptions, meta_description: metaDescription, canonical_url: canonicalUrl, featured_image: featuredImage || defaultImage,
    featured_image_alt: effectiveCoverAlt, author_id: authorId === "" ? post?.author_id : authorId,
    author_name: authors.find(a => a.id === authorId)?.name ?? (post as PostDetail | undefined)?.author_name,
    category_name: categories.find(c => c.id === categoryId)?.name, category_slug: categories.find(c => c.id === categoryId)?.slug,
    published_at: publishedAt && Number.isFinite(Date.parse(publishedAt)) ? new Date(publishedAt).toISOString() : post?.published_at ?? null,
    post_format: post?.post_format, schema_type: schemaType, custom_schema_json: customSchemaJson, faqs, updated_at: post?.updated_at,
  } as PostDetail & { status: string }, schemaSettings);
  const seoReport = analyzeSeo({
    defaultSocialImage: schemaSettings.default_social_image, globalIndexEnabled: currentSchema.data?.settings.seo_robots_index !== false, siteTitle: currentSchema.data?.settings.site_title ?? "", robotsTxt: currentSchema.data ? currentSchema.data.settings.robots_txt ?? "" : undefined,
    kind: "post",
    title,
    slug: slug || toSlug(title),
    contentHtml,
    metaTitle,
    metaDescription,
    excerpt,
    focusKeyword, secondaryKeywords, pillar: seoOptions.pillar,
    canonicalUrl,
    robotsMeta,
    status, redirectConfigured: !!seoOptions.redirect || hasActiveSeoRedirect(redirects.data?.items,seoPublicPath("post",slug || toSlug(title))),
    featuredImage: featuredImage || defaultImage,
    featuredImageAlt: effectiveCoverAlt,
    ogTitle, ogDescription, ogImage, twitterCard, twitterTitle: seoOptions.twitterTitle, twitterDescription: seoOptions.twitterDescription,
    twitterImage: seoOptions.twitterImage, twitterUseFacebook: seoOptions.twitterUseFacebook,
    schemaPreview: draftPostSchema.entries, globalSchemaJson: schemaSettings.custom_global_jsonld,
    schemaGeneration: { disabled: draftPostSchema.disabled, error: draftPostSchema.disabled ? undefined : draftPostSchema.custom.error, warnings: draftPostSchema.disabled ? undefined : draftPostSchema.warnings },
  });

  async function restoreRevision(rev: RevisionItem) {
    if (!editId) return;
    await adminFetch(`/api/admin/posts/${encodeURIComponent(editId)}/revisions/${rev.id}/restore`, { method: "POST" });
    setTitle(rev.title);
    setExcerpt(rev.excerpt);
    setContentHtml(rev.content_html);
    setCompareRev(null);
    setMessage({ text: `Restored revision from ${new Date(rev.created_at).toLocaleString()}.` });
    void loadRevisions();
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setMessage(undefined);
    const options = { ...seoOptions };
    if (limited) {
      delete options.redirect;
      delete options.schemas;
      delete options.primarySchema;
    }
    const seo = seoEditorOptionsInput.safeParse(options);
    const canonical = canonicalUrlInput.safeParse(canonicalUrl);
    if (!seo.success || (!canonical.success && canonicalUrl !== post?.canonical_url)) {
      setMessage({ text: !seo.success ? seo.error.issues[0]?.message ?? "Invalid SEO settings." : "Enter a valid canonical URL without a fragment.", error: true });
      setSaving(false);
      return;
    }
    const payload = {
      seo_options: seo.data,
      title,
      slug: editId ? (slug || toSlug(title)) : (slugTouched ? slug || undefined : undefined),
      excerpt,
      content_html: contentHtml,
      featured_image: featuredImage || defaultImage,
      category_id: categoryId === "" ? null : categoryId,
      author_id: limited || authorId === "" ? null : authorId,
      tags: tagsInput.split(",").map((t) => t.trim()).filter(Boolean),
      status,
      published_at: publishedAt && (!limited || status === "published") ? new Date(publishedAt).toISOString() : null,
      is_featured: isFeatured,
      is_editors_pick: isEditorsPick,
      is_trending: isTrending,
      show_toc: showToc,
      post_format: post?.post_format,
      reading_time: readingTime,
      meta_title: metaTitle,
      meta_description: metaDescription,
      canonical_url: canonicalUrl,
      focus_keyword: focusKeyword,
      secondary_keywords: secondaryKeywords,
      robots_meta: robotsMeta,
      og_title: ogTitle,
      og_description: ogDescription,
      og_image: ogImage,
      twitter_card: twitterCard,
      schema_type: schemaType,
      custom_schema_json: customSchemaJson,
      comments_enabled: commentsEnabled,
      faqs: faqs.filter((faq) => faq.question.trim() || faq.answer.trim())
    };

    if (customSchemaJson.trim()) {
      const problem = customSchemaProblem(customSchemaJson, "post");
      if (problem && customSchemaJson !== post?.custom_schema_json) {
        setSaving(false);
        setMessage({ text: "Custom JSON-LD: " + problem, error: true });
        return;
      }
    }

    try {
      if (editId) {
        await adminFetch("/api/admin/posts/" + encodeURIComponent(editId), { method: "PUT", body: JSON.stringify(payload) });
        seoDraft.saved();
        setMessage({ text: "Post updated." });
      } else {
        await adminFetch("/api/admin/posts", { method: "POST", body: JSON.stringify(payload) });
        seoDraft.saved();
        router.push("/admin/posts");
      }
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Could not save the post.", error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="cf-workspace cf-post-editor" onSubmit={onSubmit}>
      <AdminPageHeader title={editId ? "Edit Post" : "New Post"} description="Write your post and choose when to publish it."
        actions={<><BackToPosts /><button type="button" className="cf-button" onClick={openPreviewInNewTab}>
          <AdminOutlineIcon name="eye" size={16} />
          Preview
        </button><button type="submit" className="cf-button cf-button-primary" disabled={saving}>
          <AdminOutlineIcon name={saving ? "refresh" : "check"} size={17} className={saving ? "cf-spinning" : undefined} />
          {saving ? "Saving…" : "Save Post"}
        </button></>} />
      {message && <AdminFeedback message={message} />}

      <fieldset className="cf-editor-fields" disabled={saving}>
        <div className="cf-detail-grid">
          <div className="cf-panel-stack">
            <section className="cf-panel" aria-label="Post content">
              <AdminPanelHeader title="Article" icon="content" />
              <div className="cf-panel-body cf-form-stack">
                <div className="cf-field">
                  <label htmlFor="post-title">Title</label>
                  <input
                    id="post-title"
                    className="cf-input"
                    value={title}
                    onChange={(e) => {
                      const nextTitle = e.target.value;
                      setTitle(nextTitle);
                      if (!slugTouched) setSlug(toSlug(nextTitle));
                    }}
                    minLength={3}
                    maxLength={255}
                    required
                  />
                </div>
                <AdminSlugField
                  id="post-slug"
                  label="URL Slug"
                  prefix="/blog/"
                  value={slug}
                  onChange={(nextSlug) => {
                    setSlugTouched(Boolean(nextSlug));
                    setSlug(nextSlug);
                  }}
                />
                <div className="cf-field">
                  <label htmlFor="post-excerpt">Excerpt</label>
                  <textarea id="post-excerpt" className="cf-input" rows={3} value={excerpt} onChange={(e) => setExcerpt(e.target.value)} maxLength={1000} />
                </div>
                <div className="cf-field">
                  <label htmlFor="post-content">Content</label>
                  <AdminRichEditor
                    id="post-content"
                    value={contentHtml}
                    onChange={setContentHtml}
                    draftKey={`post-${editId || "new"}`}
                    minHeight={380}
                    allowImageReplacement
                  />
                </div>
              </div>
            </section>

            <section className="cf-panel" aria-label="Frequently asked questions">
              <AdminPanelHeader title="FAQs" />
              <div className="cf-panel-body"><ContentFaqFields prefix="post-faq" value={faqs} onChange={setFaqs} /></div>
            </section>
          </div>

          <div className="cf-panel-stack">
            <section className="cf-panel cf-editor-settings" aria-label="Publishing">
              <AdminPanelHeader title="Publishing" icon="publishing" />
              <div className="cf-panel-body cf-form-stack">
                <div className="cf-field">
                  <label htmlFor="post-status">Status</label>
                  <select id="post-status" className="cf-input" value={status} onChange={(e) => setStatus(e.target.value)}>
                    <option value="draft">Draft</option>
                    {role !== "contributor" && <option value="published">Published</option>}
                    <option value="pending">Pending review</option>
                    {!limited && <><option value="scheduled">Scheduled</option>
                    <option value="archived">Archived</option>
                    {post?.status === "trash" && <option value="trash">Trash</option>}</>}
                  </select>
                </div>
                {(status === "scheduled" || status === "published") && (
                  <div className="cf-field">
                    <label htmlFor="post-publish-date">{status === "scheduled" ? "Schedule Date & Time" : "Publish Date"}</label>
                    <input id="post-publish-date" type="datetime-local" className="cf-input" required={status === "scheduled"} value={publishedAt} onChange={(e) => setPublishedAt(e.target.value)} />
                  </div>
                )}
                <div className="cf-field">
                  <label htmlFor="post-author">Author</label>
                  <select id="post-author" disabled={limited} className="cf-input" value={authorId} onChange={(e) => setAuthorId(e.target.value ? Number(e.target.value) : "")}>
                    <option value="">Current User</option>
                    {authors.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.role})</option>)}
                  </select>
                </div>
                <div className="cf-field">
                  <label htmlFor="post-category">Category</label>
                  <select id="post-category" className="cf-input" value={categoryId} disabled={categoryList.loading || Boolean(categoryList.error)} onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : "")}>
                    <option value="">{categoryList.loading ? "Loading categories…" : "Uncategorized"}</option>
                    {categoryId !== "" && !categories.some((category) => category.id === categoryId) && <option value={categoryId}>Current category</option>}
                    {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                  </select>
                  {categoryList.error && <small><button className="cf-button cf-button-small" type="button" onClick={categoryList.reload}>Retry Categories</button></small>}
                </div>
                <div className="cf-field">
                  <label htmlFor="post-tags">Tags (comma separated)</label>
                  <input id="post-tags" className="cf-input" placeholder="e.g. Trending, Lifestyle" value={tagsInput} onChange={(e) => setTagsInput(e.target.value)} />
                </div>
                <div className="cf-field">
                  <label htmlFor="post-reading-time">Reading Time (minutes)</label>
                  <input id="post-reading-time" type="number" min={1} max={120} className="cf-input" value={readingTime} onChange={(e) => setReadingTime(Number(e.target.value) || 1)} />
                </div>
                {limited ? <div className="cf-field"><label htmlFor="post-cover-url">Featured Image URL</label><input id="post-cover-url" className="cf-input" value={featuredImage} onChange={(event) => setFeaturedImage(event.target.value)} /></div> : <AdminImageUploadField
                  id="post-cover"
                  label="Featured Image"
                  value={featuredImage}
                  onChange={setFeaturedImage}
                  onAltTextChange={(url, alt) => setLiveCoverAlt({ url, alt })}
                  folder="Posts"
                />}
                <div className="cf-editor-preferences">
                  {!limited && <><label className="cf-check"><input className="cf-check-input" type="checkbox" checked={isFeatured} onChange={(e) => setIsFeatured(e.target.checked)} /> Hero Featured</label>
                  <label className="cf-check"><input className="cf-check-input" type="checkbox" checked={isEditorsPick} onChange={(e) => setIsEditorsPick(e.target.checked)} /> Editor&apos;s Pick</label>
                  <label className="cf-check"><input className="cf-check-input" type="checkbox" checked={isTrending} onChange={(e) => setIsTrending(e.target.checked)} /> Trending</label></>}
                  <label className="cf-check"><input className="cf-check-input" type="checkbox" checked={showToc} onChange={(e) => setShowToc(e.target.checked)} /> Show Table of Contents</label>
                  <label className="cf-check"><input className="cf-check-input" type="checkbox" checked={commentsEnabled} onChange={(e) => setCommentsEnabled(e.target.checked)} /> Allow Comments</label>
                </div>
              </div>
            </section>

            <section className="cf-panel" aria-label="Search display">
              <AdminPanelHeader title="SEO & Social Meta" icon="seo" />
              <div className="cf-panel-body cf-form-stack">
                <ContentSeoFields schemaConfig={currentSchema.data?.settings.schema_config} siteTitle={currentSchema.data?.settings.site_title ?? ""} favicon={currentSchema.data?.settings.favicon_url} globalIndexEnabled={currentSchema.data?.settings.seo_robots_index} contentHtml={contentHtml} kind="post" title={title} effectiveSlug={slug || toSlug(title)} excerpt={excerpt}
                  slug={[slug, value => { setSlugTouched(Boolean(value)); setSlug(value); }]} image={featuredImage || defaultImage}
                  metaTitle={[metaTitle, setMetaTitle]} description={[metaDescription, setMetaDescription]}
                  focus={[focusKeyword, setFocusKeyword]} secondary={[secondaryKeywords, setSecondaryKeywords]}
                  robots={[robotsMeta, setRobotsMeta]} canonical={[canonicalUrl, setCanonicalUrl]}
                  ogTitle={[ogTitle, setOgTitle]} ogDescription={[ogDescription, setOgDescription]} ogImage={[ogImage, setOgImage]}
                  twitterCard={[twitterCard, setTwitterCard]} options={seoOptions}
                  onOptions={(patch: Partial<SeoEditorOptions>) => setSeoOptions(previous => ({ ...previous, ...patch }))}
                  limited={limited} news={schemaType === "NewsArticle" || schemaType === "Automatic" && readSchemaSettings(currentSchema.data?.settings.schema_config).default_post_schema === "NewsArticle"}
                  draft={<SeoDraftRecovery draft={seoDraft} />}
                  schema={<ContentSchemaFields kind="post" mode={schemaType} custom={customSchemaJson} options={seoOptions} onOptions={patch => setSeoOptions(previous => ({ ...previous, ...patch }))}
                  onMode={value => setSchemaType(value as typeof schemaType)} onCustom={setCustomSchemaJson} advanced={!limited}
                  preview={() => {
                    const report = draftPostSchema;
                    return { entries: report.entries, warnings: [...report.warnings, ...(report.custom.error ? [report.custom.error] : [])] };
                  }} />} />
              </div>
            </section>

            <section className="cf-panel cf-post-seo-analyzer" aria-label="SEO Analyzer">
              <AdminPanelHeader title="SEO Analyzer" icon="seo" />
              <div className="cf-panel-body"><AdminSeoReport report={seoReport} editor /></div>
            </section>

            {editId && (
              <section className="cf-panel" aria-label="Post Revisions">
                <AdminPanelHeader title={`Revisions (${revisionsList.length})`} icon="content" />
                <div className="cf-panel-body cf-form-stack">
                  {revisionsList.length === 0 ? (
                    <span className="cf-field-hint">No saved revisions yet.</span>
                  ) : (
                    revisionsList.slice(0, 6).map((rev) => (
                      <div key={rev.id} className="pb-2" style={{ borderBottom: "1px solid var(--cf-border, #e5e7eb)" }}>
                        <div style={{ fontSize: 13 }}>
                          <strong>{rev.author_name}</strong> &middot; {new Date(rev.created_at).toLocaleString()}
                        </div>
                        <div className="cf-actions mt-1">
                          <button type="button" className="cf-button cf-button-small" onClick={() => setCompareRev(compareRev?.id === rev.id ? null : rev)}>
                            {compareRev?.id === rev.id ? "Close Compare" : "Compare"}
                          </button>
                          {!limited && <button type="button" className="cf-button cf-button-small cf-button-primary" onClick={() => restoreRevision(rev)}>
                            Restore
                          </button>}
                        </div>
                        {compareRev?.id === rev.id && (
                          <div className="mt-2 p-2" style={{ background: "rgba(0,0,0,0.03)", borderRadius: 6, fontSize: 12 }}>
                            <div><strong>Revision Title:</strong> {rev.title}</div>
                            <div><strong>Current Title:</strong> {title}</div>
                            <div className="mt-1"><strong>Revision Length:</strong> {rev.content_html.replace(/<[^>]+>/g, " ").trim().split(/\s+/).length} words vs Current {seoReport.wordCount} words</div>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </section>
            )}
          </div>
        </div>
      </fieldset>
    </form>
  );
}

function toLocalDateTimeInput(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  date.setTime(date.getTime() - date.getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
}
