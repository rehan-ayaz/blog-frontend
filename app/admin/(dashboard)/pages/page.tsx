"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Fragment, useEffect, useMemo, useState, type FormEvent } from "react";
import { ContactFormSelection } from "@/components/admin/ContactFormSelection";
import { defaultSiteContact, siteContactSchema } from "@/backend/src/site-config";
import { readHomepageConfig } from "@/backend/src/homepage";

type SiteContact = typeof defaultSiteContact;
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminImageUploadField } from "@/components/admin/AdminImageUploadField";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, AdminStatus, type AdminMessage } from "@/components/admin/AdminPage";
import { AdminRichEditor } from "@/components/admin/AdminRichEditor";
import { ContentFaqFields, ContentSchemaFields } from "@/components/admin/ContentSchemaFields";
import { buildPageJsonLd } from "@/lib/seo";
import { customSchemaProblem, readSchemaSettings } from "@/backend/src/seo-schema";
import type { FaqItem, PageItem } from "@/lib/types";
import { AdminSeoReport } from "@/components/admin/AdminSeoReport";
import { PageRevisionPanel } from "@/components/admin/PageRevisionPanel";
import { AdminSeoScore } from "@/components/admin/AdminSeoScore";
import { analyzeSavedSeo, analyzeSeo, hasActiveSeoRedirect, seoPublicPath, type SeoRedirect } from "@/backend/src/seo-analysis";
import { AdminSearchInput } from "@/components/admin/AdminSearchInput";
import { AdminSlugField, toSlug } from "@/components/admin/AdminSlugField";
import { MonthPicker } from "@/components/admin/MonthPicker";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";
import { ContentSeoFields } from "@/components/admin/ContentSeoFields";
import { analyzeListingSeo, homepageListingFields } from "@/lib/public-seo-audit";
import { SeoDraftRecovery, useSeoDraft } from "@/components/admin/useSeoDraft";
import { readSeoEditorOptions, seoEditorOptionsInput, type SeoEditorOptions } from "@/backend/src/seo-editor-options";

interface PageRow {
  id: number;
  title: string;
  slug: string;
  content_html: string;
  featured_image: string;
  featured_image_alt?: string | null;
  template?: "default" | "full-width" | "landing";
  parent_id?: number | null;
  schema_type?: NonNullable<PageItem["schema_type"]>;
  custom_schema_json?: string;
  faqs?: FaqItem[];
  meta_title: string;
  seo_options?: SeoEditorOptions;
  meta_description: string;
  focus_keyword?: string;
  secondary_keywords?: string;
  robots_meta?: string;
  og_title?: string;
  og_description?: string;
  og_image?: string;
  status: "published" | "draft";
  created_at?: string;
  updated_at?: string;
}

type PageStatusFilter = "all" | "published" | "draft";
type SortCol = "title" | "date";
type SortDir = "asc" | "desc";

const homepage: Pick<PageRow, "title" | "slug" | "status" | "created_at" | "updated_at"> & { id: null } = {
  id: null,
  title: "Home Page",
  slug: "",
  status: "published",
};

export default function AdminPagesPage() {
  const findId = Number(useSearchParams().get("find"));
  const pages = useAdminResource<{ items: PageRow[] }>("/api/admin/pages");
  const settingsRes = useAdminResource<{ settings: { site_contact?: unknown; contact_form_id?: unknown; homepage?: unknown; seo_robots_index?: boolean; robots_txt?: string; favicon_url?: string; schema_config?: unknown; site_title?: string; "listing_seo:homepage:0"?: unknown } }>("/api/admin/settings");
  const redirects=useAdminResource<{items:SeoRedirect[]}>("/api/admin/redirects");
  const allItems = pages.data?.items ?? [];
  const libraryItems = useMemo(() => [homepage, ...allItems], [allItems]);

  const [siteContact, setSiteContact] = useState<SiteContact>(defaultSiteContact);
  useEffect(() => {
    const parsed = siteContactSchema.safeParse(settingsRes.data?.settings?.site_contact);
    if (parsed.success) setSiteContact(parsed.data);
  }, [settingsRes.data]);

  // Mode: library list vs full-width page editor
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);

  // Library filters & pagination
  const [statusFilter, setStatusFilter] = useState<PageStatusFilter>("all");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [appliedDate, setAppliedDate] = useState("");
  const [{ sortBy, sortDir }, setSort] = useState<{ sortBy: SortCol; sortDir: SortDir }>({ sortBy: "date", sortDir: "desc" });
  const [pageNum, setPageNum] = useState(1);
  const limit = 10;

  // Selection & bulk actions
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkAction, setBulkAction] = useState("");
  const [bulkSaving, setBulkSaving] = useState(false);
  const [pendingRowId, setPendingRowId] = useState<number>();

  // Quick edit
  const [quickEditId, setQuickEditId] = useState<number | null>(null);
  const [qeTitle, setQeTitle] = useState("");
  const [qeSlug, setQeSlug] = useState("");
  const [qeStatus, setQeStatus] = useState<"published" | "draft">("published");
  const [qeSaving, setQeSaving] = useState(false);

  // Full Editor fields
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [contentHtml, setContentHtml] = useState("");
  const [featuredImage, setFeaturedImage] = useState("");
  const [liveCoverAlt, setLiveCoverAlt] = useState<{ url: string; alt: string }>();
  const [template, setTemplate] = useState<"default" | "full-width" | "landing">("default");
  const [parentId, setParentId] = useState<number | null>(null);
  const [seoOptions, setSeoOptions] = useState<SeoEditorOptions>({});
  const [metaTitle, setMetaTitle] = useState("");
  const [metaDescription, setMetaDescription] = useState("");
  const [focusKeyword, setFocusKeyword] = useState("");
  const [secondaryKeywords, setSecondaryKeywords] = useState("");
  const [robotsMeta, setRobotsMeta] = useState("index,follow");
  const [ogTitle, setOgTitle] = useState("");
  const [ogDescription, setOgDescription] = useState("");
  const [ogImage, setOgImage] = useState("");
  const [status, setStatus] = useState<"published" | "draft">("published");
  const [schemaType, setSchemaType] = useState<NonNullable<PageItem["schema_type"]>>("Automatic");
  const [customSchema, setCustomSchema] = useState("");
  const [faqs, setFaqs] = useState<FaqItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<AdminMessage>();
  const seoDraft = useSeoDraft(editorOpen ? `page-${editingId ?? "new"}` : null, {
    slug, slugTouched, metaTitle, metaDescription, focusKeyword, secondaryKeywords, robotsMeta,
    ogTitle, ogDescription, ogImage, schemaType, customSchema, options: seoOptions,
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
    setCustomSchema(draft.customSchema);
    setSeoOptions(draft.options);
  });
  const effectiveCoverAlt = liveCoverAlt?.url === featuredImage ? liveCoverAlt.alt : undefined;
  const ancestors: { title: string; slug: string }[] = [];
  if (editorOpen) {
    const seen = new Set<number>();
    let id = parentId;
    while (id != null && !seen.has(id)) {
      seen.add(id);
      const row = allItems.find(item => item.id === id);
      if (!row || row.status !== "published") break;
      ancestors.unshift({ title: row.title, slug: row.slug });
      id = row.parent_id ?? null;
    }
  }
  const schemaSettings = readSchemaSettings(settingsRes.data?.settings.schema_config);
  const draftPageSchema = editorOpen ? buildPageJsonLd({ title, slug: slug || toSlug(title), meta_description: metaDescription,
    featured_image: featuredImage, template, status, ancestors, seo_options: seoOptions, schema_type: schemaType,
    custom_schema_json: customSchema, faqs }, schemaSettings) : undefined;
  const editorSeo = draftPageSchema ? analyzeSeo({
    kind: "page", title, slug: slug || toSlug(title), contentHtml, template, metaTitle, metaDescription,
    defaultSocialImage: schemaSettings.default_social_image, globalIndexEnabled: settingsRes.data?.settings.seo_robots_index !== false, siteTitle: settingsRes.data?.settings.site_title ?? "", robotsTxt: settingsRes.data ? settingsRes.data.settings.robots_txt ?? "" : undefined,
    focusKeyword, secondaryKeywords, pillar: seoOptions.pillar, canonicalUrl: seoOptions.canonicalUrl,
    robotsMeta, status, redirectConfigured: !!seoOptions.redirect || hasActiveSeoRedirect(redirects.data?.items,seoPublicPath("page",slug || toSlug(title))), featuredImage, featuredImageAlt: effectiveCoverAlt, ogTitle, ogDescription, ogImage,
    twitterCard: seoOptions.twitterCard || undefined, twitterTitle: seoOptions.twitterTitle, twitterDescription: seoOptions.twitterDescription,
    twitterImage: seoOptions.twitterImage, twitterUseFacebook: seoOptions.twitterUseFacebook,
    schemaPreview: draftPageSchema.entries, globalSchemaJson: schemaSettings.custom_global_jsonld,
    schemaGeneration: { disabled: draftPageSchema.disabled, error: draftPageSchema.disabled ? undefined : draftPageSchema.custom.error, warnings: draftPageSchema.disabled ? undefined : draftPageSchema.warnings },
  }) : undefined;
  const homepageSettings = settingsRes.data?.settings;
  const homeMetadata = homepageSettings ? readHomepageConfig(homepageSettings).seo : undefined;
  const homepageSeo = homeMetadata ? analyzeListingSeo("homepage", "", homepageListingFields(homeMetadata,homepageSettings?.["listing_seo:homepage:0"]), { defaultSocialImage: schemaSettings.default_social_image, globalIndexEnabled: homepageSettings?.seo_robots_index !== false, siteTitle: homepageSettings?.site_title ?? "", robotsTxt: homepageSettings?.robots_txt ?? "", redirectConfigured:hasActiveSeoRedirect(redirects.data?.items,"/") }) : undefined;

  const pageById = new Map(allItems.map(page => [page.id, page]));
  const allowedParents = allItems.filter(candidate => {
    const seen = new Set<number>();
    let page: PageRow | undefined = candidate;
    while (page) {
      if (page.id === editingId || seen.has(page.id)) return false;
      seen.add(page.id);
      page = page.parent_id == null ? undefined : pageById.get(page.parent_id);
    }
    return true;
  });

  function openNewEditor() {
    setEditingId(null);
    setTitle("");
    setSlug("");
    setSlugTouched(false);
    setContentHtml("<p></p>");
    setFeaturedImage("");
    setLiveCoverAlt(undefined);
    setTemplate("default");
    setParentId(null);
    setSeoOptions({});
    setMetaTitle("");
    setMetaDescription("");
    setFocusKeyword("");
    setSecondaryKeywords("");
    setRobotsMeta("index,follow");
    setOgTitle("");
    setOgDescription("");
    setOgImage("");
    setStatus("published");
    setSchemaType("Automatic"); setCustomSchema(""); setFaqs([]);
    setMessage(undefined);
    setEditorOpen(true);
  }

  function openEditEditor(p: PageRow) {
    setEditingId(p.id);
    setTitle(p.title);
    setSlug(p.slug);
    setSlugTouched(true);
    setContentHtml(p.content_html || "<p></p>");
    setFeaturedImage(p.featured_image || "");
    setLiveCoverAlt(p.featured_image ? { url: p.featured_image, alt: p.featured_image_alt ?? "" } : undefined);
    setTemplate(p.template || "default");
    setParentId(p.parent_id ?? null);
    setSeoOptions(readSeoEditorOptions(p.seo_options));
    setMetaTitle(p.meta_title || "");
    setMetaDescription(p.meta_description || "");
    setFocusKeyword(p.focus_keyword || "");
    setSecondaryKeywords(p.secondary_keywords || "");
    setRobotsMeta(p.robots_meta || "index,follow");
    setOgTitle(p.og_title || "");
    setOgDescription(p.og_description || "");
    setOgImage(p.og_image || "");
    setStatus(p.status);
    setSchemaType(p.schema_type ?? "Automatic"); setCustomSchema(p.custom_schema_json ?? ""); setFaqs(p.faqs ?? []);
    setMessage(undefined);
    setEditorOpen(true);
  }

  async function onSubmitEditor(e: FormEvent) {
    e.preventDefault();
    const schemaIssue = customSchemaProblem(customSchema, "page");
    if (schemaIssue && customSchema !== (editingId ? pageById.get(editingId)?.custom_schema_json : undefined)) {
      setMessage({ text: "Custom JSON-LD: " + schemaIssue, error: true });
      return;
    }
    setSaving(true);
    setMessage(undefined);
    try {
      const seo = seoEditorOptionsInput.safeParse(seoOptions);
      if (!seo.success) throw new Error(seo.error.issues[0]?.message || "Invalid SEO settings.");
      const payload = {
        seo_options: seo.data,
        title: title.trim(),
        slug: slug.trim() || toSlug(title),
        content_html: contentHtml,
        featured_image: featuredImage.trim(),
        template,
        parent_id: parentId,
        meta_title: metaTitle.trim(),
        meta_description: metaDescription.trim(),
        focus_keyword: focusKeyword.trim(),
        secondary_keywords: secondaryKeywords.trim(),
        robots_meta: robotsMeta,
        og_title: ogTitle.trim(),
        og_description: ogDescription.trim(),
        og_image: ogImage.trim(),
        status, schema_type: schemaType, custom_schema_json: customSchema,
        faqs: faqs.filter(item => item.question.trim() || item.answer.trim()),
      };
      if (editingId) {
        await adminFetch(`/api/admin/pages/${editingId}`, { method: "PUT", body: JSON.stringify(payload) });
        if (payload.slug === "contact") {
          const parsedContact = siteContactSchema.safeParse(siteContact);
          if (parsedContact.success) {
            await adminFetch("/api/admin/settings", {
              method: "PUT",
              body: JSON.stringify({ site_contact: parsedContact.data }),
            });
            settingsRes.reload();
          }
        }
        setMessage({ text: "Page updated." });
      } else {
        await adminFetch("/api/admin/pages", { method: "POST", body: JSON.stringify(payload) });
        setMessage({ text: "Page created." });
      }
      seoDraft.saved();
      setEditorOpen(false);
      pages.reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not save page.", error: true });
    } finally {
      setSaving(false);
    }
  }

  function openQuickEdit(p: PageRow) {
    setQuickEditId(p.id);
    setQeTitle(p.title);
    setQeSlug(p.slug);
    setQeStatus(p.status);
  }

  async function handleQuickEditSave(e: FormEvent) {
    e.preventDefault();
    if (!quickEditId) return;
    const orig = allItems.find((x) => x.id === quickEditId);
    if (!orig) return;
    setQeSaving(true);
    setMessage(undefined);
    try {
      await adminFetch(`/api/admin/pages/${quickEditId}`, {
        method: "PUT",
        body: JSON.stringify({
          title: qeTitle.trim(),
          slug: qeSlug.trim() || toSlug(qeTitle),
          content_html: orig.content_html,
          featured_image: orig.featured_image,
          meta_title: orig.meta_title,
          meta_description: orig.meta_description,
          template: orig.template,
          focus_keyword: orig.focus_keyword,
          secondary_keywords: orig.secondary_keywords,
          robots_meta: orig.robots_meta,
          og_title: orig.og_title,
          og_description: orig.og_description,
          og_image: orig.og_image,
          status: qeStatus,
        }),
      });
      setQuickEditId(null);
      setMessage({ text: "Page updated." });
      pages.reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Quick Edit failed.", error: true });
    } finally {
      setQeSaving(false);
    }
  }

  async function onDelete(p: PageRow) {
    if (!confirm(`Delete page "${p.title}"?`)) return;
    setPendingRowId(p.id);
    setMessage(undefined);
    try {
      await adminFetch(`/api/admin/pages/${p.id}`, { method: "DELETE" });
      setMessage({ text: `Page "${p.title}" deleted.` });
      setSelectedIds((prev) => prev.filter((x) => x !== p.id));
      pages.reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Delete failed.", error: true });
    } finally {
      setPendingRowId(undefined);
    }
  }

  async function handleBulkApply() {
    if (!bulkAction || selectedIds.length === 0) return;
    if (bulkAction === "delete" && !confirm(`Delete ${selectedIds.length} selected pages?`)) return;
    setBulkSaving(true);
    setMessage(undefined);
    try {
      for (const id of selectedIds) {
        if (bulkAction === "delete") {
          await adminFetch(`/api/admin/pages/${id}`, { method: "DELETE" });
        } else {
          const orig = allItems.find((x) => x.id === id);
          if (!orig) continue;
          await adminFetch(`/api/admin/pages/${id}`, {
            method: "PUT",
            body: JSON.stringify({
              title: orig.title,
              slug: orig.slug,
              content_html: orig.content_html,
              featured_image: orig.featured_image,
              meta_title: orig.meta_title,
              meta_description: orig.meta_description,
              template: orig.template,
              focus_keyword: orig.focus_keyword,
              secondary_keywords: orig.secondary_keywords,
              robots_meta: orig.robots_meta,
              og_title: orig.og_title,
              og_description: orig.og_description,
              og_image: orig.og_image,
              status: bulkAction === "publish" ? "published" : "draft",
            }),
          });
        }
      }
      setSelectedIds([]);
      setBulkAction("");
      setMessage({ text: "Bulk action applied." });
      pages.reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Bulk action failed.", error: true });
    } finally {
      setBulkSaving(false);
    }
  }

  const counts = useMemo(() => {
    let published = 0;
    let draft = 0;
    for (const item of libraryItems) {
      if (item.status === "published") published++;
      else draft++;
    }
    return { all: libraryItems.length, published, draft };
  }, [libraryItems]);

  const filteredItems = useMemo(() => {
    const q = appliedSearch.trim().toLowerCase();
    const list = libraryItems.filter((item) => {
      if (findId > 0) return item.id === findId;
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (q && !item.title.toLowerCase().includes(q) && !item.slug.toLowerCase().includes(q)) return false;
      if (appliedDate) {
        const raw = item.updated_at || item.created_at || "";
        if (!raw.startsWith(appliedDate)) return false;
      }
      return true;
    });
    return list.sort((a, b) => {
      if (sortBy === "title") {
        return sortDir === "asc" ? a.title.localeCompare(b.title) : b.title.localeCompare(a.title);
      }
      const da = new Date(a.updated_at || a.created_at || 0).getTime();
      const db = new Date(b.updated_at || b.created_at || 0).getTime();
      return sortDir === "asc" ? da - db : db - da;
    });
  }, [libraryItems, statusFilter, appliedSearch, appliedDate, sortBy, sortDir, findId]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / limit));
  const safePage = findId > 0 ? 1 : Math.min(pageNum, totalPages);
  const visibleItems = filteredItems.slice((safePage - 1) * limit, safePage * limit);
  const selectableIds = visibleItems.flatMap((item) => item.id === null ? [] : [item.id]);
  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => selectedIds.includes(id));
  const actionPending = bulkSaving || qeSaving || pendingRowId !== undefined;

  if (editorOpen) {
    return (
      <form className="cf-workspace cf-page-editor" onSubmit={onSubmitEditor}>
        <AdminPageHeader
          title={editingId ? "Edit Page" : "New Page"}
          description="Edit the content, URL, featured image and SEO settings."
          actions={
            <>
              <button type="button" className="cf-button" onClick={() => setEditorOpen(false)}>
                <AdminOutlineIcon name="arrow-left" size={17} /> All Pages
              </button>
              <button type="submit" className="cf-button cf-button-primary" disabled={saving}>
                <AdminOutlineIcon name={saving ? "refresh" : "check"} size={17} className={saving ? "cf-spinning" : undefined} />
                {saving ? "Saving…" : "Save Page"}
              </button>
            </>
          }
        />

        {message && <AdminFeedback message={message} />}

        <fieldset className="cf-editor-fields" disabled={saving}>
          <div className="cf-detail-grid">
            <div className="cf-panel-stack">
              <section className="cf-panel" aria-label="Page content">
                <AdminPanelHeader title="Page Content" icon="content" />
                <div className="cf-panel-body cf-form-stack">
                  <div className="cf-field">
                    <label htmlFor="pg-title">Page Title</label>
                    <input
                      id="pg-title"
                      className="cf-input"
                      value={title}
                      onChange={(e) => {
                        const nextTitle = e.target.value;
                        setTitle(nextTitle);
                        if (!slugTouched) setSlug(toSlug(nextTitle));
                      }}
                      required
                    />
                  </div>
                  <AdminSlugField
                    id="pg-slug"
                    label="URL Slug"
                    prefix="/"
                    value={slug}
                    onChange={(nextSlug) => {
                      setSlugTouched(Boolean(nextSlug));
                      setSlug(nextSlug);
                    }}
                    placeholder="about"
                    required
                  />
                  <div className="cf-field">
                    <label htmlFor="pg-html">Content</label>
                    <AdminRichEditor
                      id="pg-html"
                      value={contentHtml}
                      onChange={setContentHtml}
                      draftKey={`page-${editingId || "new"}`}
                      minHeight={380}
                    />
                  </div>
                </div>
              </section>
              <section className="cf-panel" aria-label="Page FAQs">
                <AdminPanelHeader title="FAQs" />
                <div className="cf-panel-body"><ContentFaqFields prefix="page-faq" value={faqs} onChange={setFaqs} /></div>
              </section>
            </div>

            <div className="cf-panel-stack">
              <section className="cf-panel cf-editor-settings" aria-label="Page publishing">
                <AdminPanelHeader title="Publishing" icon="publishing" />
                <div className="cf-panel-body cf-form-stack">
                  <div className="cf-field">
                    <label htmlFor="pg-status">Status</label>
                    <select id="pg-status" className="cf-input" value={status} onChange={(e) => setStatus(e.target.value as "published" | "draft")}>
                      <option value="published">Published</option>
                      <option value="draft">Draft</option>
                    </select>
                  </div>
                  <div className="cf-field">
                    <label htmlFor="pg-parent">Parent Page</label>
                    <select id="pg-parent" className="cf-input" value={parentId ?? ""} onChange={e => setParentId(e.target.value === "" ? null : Number(e.target.value))}>
                      <option value="">No parent</option>
                      {allowedParents.map(parent => <option key={parent.id} value={parent.id}>{parent.title}{parent.status === "draft" ? " (Draft)" : ""}</option>)}
                    </select>
                    <small className="cf-field-hint">Organizes breadcrumbs without changing the page URL.</small>
                  </div>
                  <div className="cf-field">
                    <label htmlFor="pg-template">Page Template</label>
                    <select id="pg-template" className="cf-input" value={template} onChange={(e) => setTemplate(e.target.value as "default" | "full-width" | "landing")}>
                      <option value="default">Default (With Sidebar)</option>
                      <option value="full-width">Full Width (No Sidebar)</option>
                      <option value="landing">Landing Page</option>
                    </select>
                  </div>
                  <AdminImageUploadField
                    id="pg-img"
                    label="Featured Image"
                    value={featuredImage}
                    onChange={setFeaturedImage}
                    onAltTextChange={(url, alt) => setLiveCoverAlt({ url, alt })}
                    folder="Pages"
                    placeholder="/images/other/about.jpg"
                  />
                </div>
              </section>

              <section className="cf-panel" aria-label="Search display">
                <AdminPanelHeader title="SEO & Social Meta" icon="seo" />
                <div className="cf-panel-body cf-form-stack">
                  <ContentSeoFields key={editingId ?? "new"} schemaConfig={settingsRes.data?.settings.schema_config} siteTitle={settingsRes.data?.settings.site_title ?? ""} favicon={settingsRes.data?.settings.favicon_url} globalIndexEnabled={settingsRes.data?.settings.seo_robots_index} contentHtml={contentHtml} kind="page" title={title} effectiveSlug={slug || toSlug(title)}
                    slug={[slug, value => { setSlugTouched(Boolean(value)); setSlug(value); }]} image={featuredImage}
                    metaTitle={[metaTitle, setMetaTitle]} description={[metaDescription, setMetaDescription]}
                    focus={[focusKeyword, setFocusKeyword]} secondary={[secondaryKeywords, setSecondaryKeywords]}
                    robots={[robotsMeta, setRobotsMeta]}
                    canonical={[seoOptions.canonicalUrl ?? "", canonicalUrl => setSeoOptions(previous => ({ ...previous, canonicalUrl }))]}
                    ogTitle={[ogTitle, setOgTitle]} ogDescription={[ogDescription, setOgDescription]} ogImage={[ogImage, setOgImage]}
                    twitterCard={[seoOptions.twitterCard ?? "", value => setSeoOptions(previous => ({ ...previous, twitterCard: value === "summary" || value === "summary_large_image" ? value : null }))]}
                    options={seoOptions} onOptions={patch => setSeoOptions(previous => ({ ...previous, ...patch }))}
                    draft={<SeoDraftRecovery draft={seoDraft} />}
                  schema={<ContentSchemaFields kind="page" mode={schemaType} custom={customSchema} options={seoOptions} onOptions={patch => setSeoOptions(previous => ({ ...previous, ...patch }))}
                    onMode={value => setSchemaType(value as typeof schemaType)} onCustom={setCustomSchema}
                    preview={() => {
                      if (!draftPageSchema) return { entries: [], warnings: [] };
                      return { entries: draftPageSchema.entries, warnings: [...draftPageSchema.warnings, ...(draftPageSchema.custom.error ? [draftPageSchema.custom.error] : [])] };
                    }} />} />
                </div>
              </section>
              {editorSeo && <section className="cf-panel cf-post-seo-analyzer" aria-label="SEO Analyzer">
                <AdminPanelHeader title="SEO Analyzer" icon="seo" />
                <div className="cf-panel-body"><AdminSeoReport report={editorSeo} editor /></div>
              </section>}
              {editingId !== null && editorSeo && <PageRevisionPanel key={editingId} pageId={editingId} title={title}
                wordCount={editorSeo.wordCount} onRestore={(page) => {
                  setTitle(page.title);
                  setContentHtml(page.content_html || "<p></p>");
                  setMessage({ text: "Page revision restored. Other page settings were not changed." });
                  pages.reload();
                }} />}

              {(slug.trim().toLowerCase() === "contact") && (
                <section className="cf-panel" aria-label="Contact details">
                  <AdminPanelHeader title="Contact Cards" icon="engagement" />
                  <div className="cf-panel-body cf-form-stack">
                    <div className="cf-field">
                      <label htmlFor="pg-cnt-phone">Phone</label>
                      <input
                        id="pg-cnt-phone"
                        className="cf-input"
                        value={siteContact.phone}
                        onChange={(e) => setSiteContact((c) => ({ ...c, phone: e.target.value }))}
                      />
                    </div>
                    <div className="cf-field">
                      <label htmlFor="pg-cnt-email">E-Mail</label>
                      <input
                        id="pg-cnt-email"
                        type="email"
                        className="cf-input"
                        value={siteContact.email}
                        onChange={(e) => setSiteContact((c) => ({ ...c, email: e.target.value }))}
                      />
                    </div>
                    <div className="cf-field">
                      <label htmlFor="pg-cnt-loc">Location</label>
                      <input
                        id="pg-cnt-loc"
                        className="cf-input"
                        value={siteContact.location}
                        onChange={(e) => setSiteContact((c) => ({ ...c, location: e.target.value }))}
                      />
                    </div>
                    <ContactFormSelection savedValue={settingsRes.data?.settings.contact_form_id} ready={Boolean(settingsRes.data)} onSaved={settingsRes.reload} />
                  </div>
                </section>
              )}
            </div>
          </div>
        </fieldset>
      </form>
    );
  }

  return (
    <div className="cf-workspace">
      <AdminPageHeader
        title="Pages"
        description="Edit your homepage and other website pages."
        actions={
          <button type="button" className="cf-button cf-button-primary" onClick={openNewEditor}>
            <AdminOutlineIcon name="plus" size={17} /> New Page
          </button>
        }
      />
      {message && <AdminFeedback message={message} />}

      {findId > 0 && <Link href="/admin/pages" className="cf-button cf-button-small">Show all pages</Link>}
      <section className="cf-panel cf-posts-panel" aria-label="Page library" aria-busy={pages.loading}>
        <AdminPanelHeader title="Page Library" icon="content" />

        <div className="cf-post-filters" data-open="true">
          <nav className="cf-filter-tabs" aria-label="Page status">
            {(
              [
                { key: "all", label: "All", count: counts.all },
                { key: "published", label: "Published", count: counts.published },
                { key: "draft", label: "Draft", count: counts.draft },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                className="cf-button cf-button-small cf-filter-tab"
                aria-current={statusFilter === tab.key ? "page" : undefined}
                onClick={() => {
                  setStatusFilter(tab.key);
                  setPageNum(1);
                }}
              >
                {tab.label}<span className="cf-filter-count">{tab.count}</span>
              </button>
            ))}
          </nav>

          <form
            className="cf-filter-fields cf-list-filters" data-filters="one"
            onSubmit={(e) => {
              e.preventDefault();
              setAppliedSearch(search);
              setAppliedDate(dateFilter);
              setPageNum(1);
            }}
          >
            <div className="cf-field cf-post-search">
              <label htmlFor="pages-search">Search</label>
              <AdminSearchInput id="pages-search" placeholder="Search pages…" value={search} onChange={setSearch} />
            </div>
            <div className="cf-field">
              <label htmlFor="pages-month">Month</label>
              <MonthPicker id="pages-month" value={dateFilter} onChange={setDateFilter} />
            </div>
            <button type="submit" className="cf-button" disabled={pages.loading || actionPending}>
              <AdminOutlineIcon name="filter" size={16} /> Filter
            </button>
          </form>
        </div>

        <div className="cf-panel-toolbar">
          <label className="cf-check">
            <input
              type="checkbox"
              className="cf-check-input"
              aria-label="Select all pages on this page"
              checked={allSelected}
              disabled={!selectableIds.length || pages.loading || actionPending}
              onChange={(e) => setSelectedIds(e.target.checked ? selectableIds : [])}
            />
            {selectedIds.length ? `${selectedIds.length} selected` : "Select All"}
          </label>
          <div className="cf-bulk-actions">
            <select
              aria-label="Bulk actions"
              className="cf-input"
              value={bulkAction}
              disabled={pages.loading || actionPending}
              onChange={(e) => setBulkAction(e.target.value)}
            >
              <option value="">Bulk Actions</option>
              <option value="publish">Publish</option>
              <option value="draft">Move to Draft</option>
              <option value="delete">Delete</option>
            </select>
            <button
              type="button"
              className="cf-button"
              disabled={!bulkAction || selectedIds.length === 0 || pages.loading || actionPending}
              onClick={() => void handleBulkApply()}
            >
              {bulkSaving ? "Applying…" : "Apply"}
            </button>
          </div>
        </div>

        <AdminResult {...pages} empty="No pages found" description="Change the search or filters, or create a page." icon="content">
          {visibleItems.length > 0 && (
            <div className="cf-table-frame">
              <table className="cf-data-table cf-posts-table cf-seo-list cf-page-list" role="table" aria-label="Pages">
                <thead>
                  <tr>
                    <th scope="col" className="cf-post-select"><span className="cf-visually-hidden">Selected</span></th>
                    <th scope="col">
                      <button
                        type="button"
                        className="cf-table-sort"
                        onClick={() => setSort((s) => ({ sortBy: "title", sortDir: s.sortBy === "title" && s.sortDir === "asc" ? "desc" : "asc" }))}
                      >
                        Title <AdminOutlineIcon name={sortBy === "title" ? (sortDir === "asc" ? "arrow-up" : "arrow-down") : "sort"} size={14} />
                      </button>
                    </th>
                    <th scope="col" className="cf-list-slug-col">Slug</th>
                    <th scope="col" className="cf-list-status-col">
                      <select
                        aria-label="Filter by status"
                        className="cf-input cf-status-col-select"
                        value={statusFilter}
                        onChange={(e) => {
                          setStatusFilter(e.target.value as PageStatusFilter);
                          setPageNum(1);
                        }}
                      >
                        <option value="all">All</option>
                        <option value="published">Published</option>
                        <option value="draft">Draft</option>
                      </select>
                    </th>
                    <th scope="col" className="cf-list-date-col">
                      <button
                        type="button"
                        className="cf-table-sort"
                        onClick={() => setSort((s) => ({ sortBy: "date", sortDir: s.sortBy === "date" && s.sortDir === "desc" ? "asc" : "desc" }))}
                      >
                        Date <AdminOutlineIcon name={sortBy === "date" ? (sortDir === "asc" ? "arrow-up" : "arrow-down") : "sort"} size={14} />
                      </button>
                    </th>
                    <th scope="col" className="cf-score-col">SEO Score</th>
                    <th scope="col" data-layout="actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleItems.map((pg) => {
                    if (pg.id === null) {
                      return (
                        <tr key="homepage">
                          <td className="cf-post-select" />
                          <td className="cf-post-name" data-layout="wide">
                            <Link href="/admin/homepage" className="cf-post-title">{pg.title}</Link>
                          </td>
                          <td data-label="Slug"><code className="cf-post-value">/</code></td>
                          <td data-label="Status"><AdminStatus value={pg.status} /></td>
                          <td>—</td>
                          <td data-label="SEO Score"><AdminSeoScore score={homepageSeo?.score} unavailable={homepageSeo?.unavailable} /></td>
                          <td data-label="Actions" data-layout="actions">
                            <div className="cf-actions cf-post-buttons">
                              <Link href="/admin/homepage" className="cf-button" title="Edit homepage">
                                <AdminOutlineIcon name="edit" size={16} /><span className="cf-post-action-label">Edit</span>
                              </Link>
                              <a href="/" target="_blank" rel="noopener noreferrer" className="cf-button" title="View page">
                                <AdminOutlineIcon name="external" size={16} /><span className="cf-post-action-label">View</span>
                              </a>
                            </div>
                          </td>
                        </tr>
                      );
                    }
                    const isSelected = selectedIds.includes(pg.id);
                    const isQuickEdit = quickEditId === pg.id;
                    const dateVal = pg.updated_at || pg.created_at;
                    const seo = analyzeSavedSeo(pg, "page", { defaultSocialImage: schemaSettings.default_social_image, globalIndexEnabled: settingsRes.data?.settings.seo_robots_index !== false, siteTitle: settingsRes.data?.settings.site_title ?? "", robotsTxt: settingsRes.data ? settingsRes.data.settings.robots_txt ?? "" : undefined,redirectConfigured:!!pg.seo_options?.redirect || hasActiveSeoRedirect(redirects.data?.items,seoPublicPath("page",pg.slug)) });
                    return (
                      <Fragment key={pg.id}>
                        <tr data-selected={isSelected}>
                          <td className="cf-post-select">
                            <input
                              type="checkbox"
                              className="cf-check-input"
                              aria-label={`Select ${pg.title}`}
                              checked={isSelected}
                              disabled={actionPending}
                              onChange={(e) =>
                                setSelectedIds((prev) => (e.target.checked ? [...prev, pg.id] : prev.filter((x) => x !== pg.id)))
                              }
                            />
                          </td>
                          <td className="cf-post-name" data-layout="wide">
                            <button type="button" className="cf-link-button cf-post-title" onClick={() => openEditEditor(pg)}>
                              {pg.title}
                            </button>
                            {pg.parent_id != null && pageById.has(pg.parent_id) && <small className="cf-field-hint">Parent: {pageById.get(pg.parent_id)?.title}</small>}
                          </td>
                          <td data-label="Slug"><code className="cf-post-value">/{pg.slug}</code></td>
                          <td data-label="Status"><AdminStatus value={pg.status} /></td>
                          <td data-label="Date">
                            {dateVal ? (
                              <time className="cf-cell-date cf-post-value" dateTime={dateVal}>
                                {new Date(dateVal).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}
                              </time>
                            ) : "—"}
                          </td>
                          <td data-label="SEO Score"><AdminSeoScore score={seo.score} unavailable={seo.unavailable} /></td>
                          <td data-label="Actions" data-layout="actions">
                            <div className="cf-actions cf-post-buttons">
                              <button type="button" className="cf-button" title="Edit" onClick={() => openEditEditor(pg)}>
                                <AdminOutlineIcon name="edit" size={16} /><span className="cf-post-action-label">Edit</span>
                              </button>
                              <button type="button" className="cf-button" title="Quick Edit" aria-expanded={isQuickEdit} onClick={() => openQuickEdit(pg)}>
                                <AdminOutlineIcon name="zap" size={16} /><span className="cf-post-action-label">Quick Edit</span>
                              </button>
                              <button type="button" className="cf-button cf-button-danger" title="Delete" disabled={actionPending} onClick={() => void onDelete(pg)}>
                                <AdminOutlineIcon name="trash" size={16} /><span className="cf-post-action-label">Delete</span>
                              </button>
                              {pg.status === "published" && (
                                <a href={`/${encodeURIComponent(pg.slug)}`} target="_blank" rel="noopener noreferrer" className="cf-button">
                                  <AdminOutlineIcon name="external" size={16} /><span className="cf-post-action-label">View</span>
                                </a>
                              )}
                            </div>
                          </td>
                        </tr>

                        {isQuickEdit && (
                          <tr className="cf-quick-edit-row">
                            <td colSpan={7} className="cf-quick-edit-cell">
                              <form className="cf-quick-form" onSubmit={handleQuickEditSave}>
                                <fieldset className="cf-form-stack" disabled={qeSaving}>
                                  <h3>Quick Edit</h3>
                                  <div className="cf-field-grid">
                                    <div className="cf-field">
                                      <label htmlFor="qe-pg-title">Title</label>
                                      <input id="qe-pg-title" className="cf-input" value={qeTitle} onChange={(e) => setQeTitle(e.target.value)} required />
                                    </div>
                                    <div className="cf-field">
                                      <label htmlFor="qe-pg-slug">Slug</label>
                                      <input id="qe-pg-slug" className="cf-input" value={qeSlug} onChange={(e) => setQeSlug(e.target.value)} required />
                                    </div>
                                    <div className="cf-field">
                                      <label htmlFor="qe-pg-status">Status</label>
                                      <select id="qe-pg-status" className="cf-input" value={qeStatus} onChange={(e) => setQeStatus(e.target.value as "published" | "draft")}>
                                        <option value="published">Published</option>
                                        <option value="draft">Draft</option>
                                      </select>
                                    </div>
                                  </div>
                                  <div className="cf-actions">
                                    <button type="submit" className="cf-button cf-button-primary" disabled={qeSaving}>
                                      {qeSaving ? "Updating…" : "Update"}
                                    </button>
                                    <button type="button" className="cf-button" onClick={() => setQuickEditId(null)}>Cancel</button>
                                  </div>
                                </fieldset>
                              </form>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </AdminResult>

        <div className="cf-panel-toolbar">
          <p className="cf-list-count">{filteredItems.length} {filteredItems.length === 1 ? "page" : "pages"}</p>
          <div className="cf-pagination">
            <button type="button" className="cf-button cf-button-small" disabled={safePage <= 1} onClick={() => setPageNum((p) => Math.max(1, p - 1))}>
              <AdminOutlineIcon name="arrow-left" size={14} /> Previous
            </button>
            <span className="cf-list-count">Page {safePage} of {totalPages}</span>
            <button type="button" className="cf-button cf-button-small" disabled={safePage >= totalPages} onClick={() => setPageNum((p) => Math.min(totalPages, p + 1))}>
              Next <AdminOutlineIcon name="arrow-right" size={14} />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
