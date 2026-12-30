"use client";

import { AdminImageUploadField } from "@/components/admin/AdminImageUploadField";
import { AdminMonacoEditor } from "@/components/admin/AdminMonacoEditor";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminSeoReport } from "@/components/admin/AdminSeoReport";
import { GoogleSearchSnippetPreview } from "@/components/admin/GoogleSearchSnippetPreview";
import { AdminSeoScore } from "@/components/admin/AdminSeoScore";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, AdminStatus, AdminTable, type AdminMessage } from "@/components/admin/AdminPage";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch } from "@/lib/admin-api";
import { readHomepageConfig } from "@/backend/src/homepage";
import { customSchemaProblem, readSchemaSettings, schemaSettingsInput, type SchemaSettings } from "@/backend/src/seo-schema";
import { buildOrganizationJsonLd, buildPageJsonLd, buildPostJsonLd, buildWebsiteJsonLd, buildAuthorProfileJsonLd, validateGeneratedSchema, validateJsonLd } from "@/lib/seo";
import { analyzeSavedSeo, seoPublicPath, hasActiveSeoRedirect, type SeoObservation, type ContentKind } from "@/backend/src/seo-analysis";
import { archiveSeoFields, authorSeoFields, formSeoFields } from "@/lib/public-metadata";
import { resolveListingSeo, type ListingSeo } from "@/backend/src/seo-listing";
import { ListingSeoControlsPanel } from "@/components/admin/ListingSeoControlsPanel";
import { useAdminRole } from "@/components/admin/AdminShell";
import { blogListingFields, homepageListingFields, type ListingFields } from "@/lib/public-seo-audit";
import type { SeoEditorOptions } from "@/backend/src/seo-editor-options";
import type { PostDetail } from "@/lib/types";

type SeoTab = "analyzer" | "schema" | "sitemap" | "robots" | "redirects" | "linking";

type SchemaResult = {
  label: string;
  data?: Record<string, unknown>;
  errors?: string[];
  note?: string;
};

function generatedResult(data: Record<string, unknown>): SchemaResult {
  return { label: String(data["@type"]), data, errors: validateGeneratedSchema(data) };
}

function customResult(label: string, check: ReturnType<typeof validateJsonLd>): SchemaResult {
  return check.parsed ? { label, data: check.parsed } : check.error
    ? { label, errors: [check.error] }
    : { label, note: "Not configured" };
}

interface AuditPost {
  id: number;
  title: string;
  slug: string;
  content_html: string;
  excerpt?: string;
  template?: string;
  meta_title: string;
  meta_description: string;
  focus_keyword: string;
  secondary_keywords?: string;
  seo_options?: SeoEditorOptions;
  canonical_url: string;
  og_title: string;
  og_description: string;
  robots_meta: string;
  status: string;
  featured_image?: string;
  featured_image_alt?: string;
  og_image?: string;
  twitter_card?: string;
  schema_type?: PostDetail["schema_type"];
  custom_schema_json?: string;
  faqs?: PostDetail["faqs"];
  author_name?: string;
  author_id?: number | null;
  category_name?: string;
  category_slug?: string;
  created_at?: string;
  published_at?: string;
  updated_at?: string;
  parent_id?: number | null;
  post_count?: number;
  profile_bio?: string;
}
type ArchiveAudit = NonNullable<Parameters<typeof archiveSeoFields>[2]> & { id: number; slug: string; post_count?: number };
type AuthorAudit = { id: number; name: string; bio?: string; avatar_url?: string; post_count?: number; seo_controls?: unknown };
type FormAudit = { id: number; name: string; slug: string; description?: string; seo_controls?: unknown };
type AuditKind = "Post" | "Page" | "Homepage" | "Blog" | "Category" | "Tag" | "Author" | "Form";
type AuditItem = AuditPost & { kind: AuditKind };

function listingAuditRow(id: number, kind: AuditKind, slug: string, fields: ListingFields, postCount?: number, defaultSocialImage?: string): AuditItem {
  const seo=resolveListingSeo({...fields,defaultSocialImage});
  return { id, kind, slug, title: fields.title, content_html: "", meta_title: seo.title,
    meta_description: seo.description ?? "", focus_keyword: "", canonical_url: seo.canonicalUrl,
    og_title: seo.ogTitle, og_description: seo.ogDescription || "",
    og_image: seo.ogImage, featured_image: fields.image??undefined, twitter_card: seo.twitterCard,
    seo_options:{twitterUseFacebook:seo.twitterUseFacebook,twitterTitle:seo.twitterTitle,twitterDescription:seo.twitterDescription,twitterImage:seo.twitterImage},
    robots_meta:seo.robotsMeta,status:"published",post_count:postCount };
}

interface RedirectRow {
  id: number;
  old_path: string;
  new_path: string;
  status_code: number;
  is_active: boolean;
  hits: number;
  has_chain?: boolean;
}

interface NotFoundRow {
  id: number;
  path: string;
  referrer: string;
  hits: number;
  last_seen_at: string;
}

export default function AdminSeoSuitePage() {
  const role=useAdminRole();
  const [authorDraft,setAuthorDraft]=useState<ListingSeo>();
  const requestedTab = useSearchParams().get("tab");
  const router = useRouter();
  const tab: SeoTab = requestedTab === "schema" || requestedTab === "sitemap" || requestedTab === "robots" ||
    requestedTab === "redirects" || requestedTab === "linking" ? requestedTab : "analyzer";
  const [message, setMessage] = useState<AdminMessage>();

  const audit = useAdminResource<{ posts: AuditPost[]; pages: AuditPost[]; categories?: ArchiveAudit[]; tags?: ArchiveAudit[]; authors?: AuthorAudit[]; forms?: FormAudit[]; schema_failures?: { entity_type: string; entity_id: string; created_at: string; message: string }[] }>("/api/admin/seo/audit");
  const siteSettings = useAdminResource<{ settings: Record<string, unknown> }>("/api/admin/settings");
  const redirects = useAdminResource<{ items: RedirectRow[] }>("/api/admin/redirects");
  const notFoundLogs = useAdminResource<{ items: NotFoundRow[] }>("/api/admin/404-logs");
  const linking = useAdminResource<{
    brokenLinks: Array<{ sourceTitle: string; sourceUrl: string; brokenHref: string }>;
    orphanPosts: Array<{ id: number; title: string; url: string }>;
    suggestions: Array<{
      postId: number;
      postTitle: string;
      postUrl: string;
      inboundCount: number;
      suggestions: Array<{ targetId: number; targetTitle: string; targetUrl: string; anchorSuggestion: string }>;
    }>;
  }>("/api/admin/seo/internal-links");
  const sitemapData = useAdminResource<{
    allowIndex?: boolean;
    homepage?: boolean;
    blog?: boolean;
    posts: Array<{ slug: string }>;
    pages: Array<{ slug: string }>;
    categories: Array<{ slug: string }>;
    tags: Array<{ slug: string }>;
    authors?: Array<{ id: number }>;
  }>("/api/public/sitemap-data");

  // Schema Manager state
  const [schemaStatus, setSchemaStatus] = useState<"loading" | "ready" | "error">("loading");
  const [defaultPostSchema, setDefaultPostSchema] = useState("BlogPosting");
  const [websiteType,setWebsiteType]=useState<SchemaSettings["website_type"]>("community_news");
  const [websiteName,setWebsiteName]=useState("");
  const [alternateName,setAlternateName]=useState("");
  const [defaultSocialImage,setDefaultSocialImage]=useState("");
  const [orgName, setOrgName] = useState("ContentFlow");
  const [orgLogo, setOrgLogo] = useState("/images/logo.svg");
  const [personName, setPersonName] = useState("ContentFlow Editorial");
  const [personUrl, setPersonUrl] = useState("/about");
  const [enableBreadcrumb, setEnableBreadcrumb] = useState(true);
  const [enableWebsiteSearch, setEnableWebsiteSearch] = useState(true);
  const [customJsonLd, setCustomJsonLd] = useState("");
  const [schemaPost, setSchemaPost] = useState("");
  const [showSchemaHealth, setShowSchemaHealth] = useState(false);
  const [schemaHealthPage, setSchemaHealthPage] = useState(0);
  const [testingSchema, setTestingSchema] = useState(false);
  const [schemaTest, setSchemaTest] = useState<{ title: string; results: SchemaResult[] }>();
  const [schemaErrors, setSchemaErrors] = useState<string[]>([]);

  // Robots.txt state
  const [robotsContent, setRobotsContent] = useState("");
  const [robotsValidation, setRobotsValidation] = useState<string>("");

  // Redirect form state
  const [editingRedirectId, setEditingRedirectId] = useState<number | null>(null);
  const [oldPath, setOldPath] = useState("");
  const [newPath, setNewPath] = useState("");
  const [statusCode, setStatusCode] = useState<301 | 302>(301);
  const [redirectActive, setRedirectActive] = useState(true);

  const [selectedAuditId, setSelectedAuditId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const s = await adminFetch<{ config: Record<string, unknown> }>("/api/admin/seo/schema");
        if (!active) return;
        if (s.config) {
          setDefaultPostSchema(String(s.config.default_post_schema || "BlogPosting"));
          const identity=readSchemaSettings(s.config);
          setWebsiteType(identity.website_type);
          setWebsiteName(identity.website_name);
          setAlternateName(identity.website_alternate_name);
          setDefaultSocialImage(identity.default_social_image);
          setOrgName(String(s.config.org_name || "ContentFlow"));
          setOrgLogo(String(s.config.org_logo || "/images/logo.svg"));
          setPersonName(String(s.config.person_name || "ContentFlow Editorial"));
          setPersonUrl(String(s.config.person_url || "/about"));
          setEnableBreadcrumb(s.config.enable_breadcrumb !== false);
          setEnableWebsiteSearch(s.config.enable_website_search !== false);
          setCustomJsonLd(String(s.config.custom_global_jsonld || ""));
        }
        setSchemaStatus("ready");
      } catch {
        if (active) setSchemaStatus("error");
      }
      try {
        const r = await adminFetch<{ content: string }>("/api/admin/seo/robots");
        if (active) setRobotsContent(r.content || "");
      } catch {
        // Keep the existing robots.txt editor value.
      }
    })();
    return () => { active = false; };
  }, []);

  function pageSchemaTarget(item: AuditPost) {
    const mapped = new Map(audit.data?.pages.map(page => [page.id, page]));
    const ancestors: { title: string; slug: string }[] = [];
    const seen = new Set<number>([item.id]);
    let parent = item.parent_id;
    while (parent != null && !seen.has(parent)) {
      seen.add(parent);
      const row = mapped.get(parent);
      if (!row || row.status !== "published") break;
      ancestors.unshift({ title: row.title, slug: row.slug });
      parent = row.parent_id;
    }
    return { ...item, ancestors } as unknown as Parameters<typeof buildPageJsonLd>[0];
  }

  function validateSchemaSettings(): SchemaSettings | undefined {
    const result = schemaSettingsInput.safeParse({
      default_post_schema: defaultPostSchema,
      website_type:websiteType, website_name:websiteName, website_alternate_name:alternateName, default_social_image:defaultSocialImage,
      org_name: orgName,
      org_logo: orgLogo,
      person_name: personName,
      person_url: personUrl,
      enable_breadcrumb: enableBreadcrumb,
      enable_website_search: enableWebsiteSearch,
      custom_global_jsonld: customJsonLd
    });
    const problem = customSchemaProblem(customJsonLd, "global");
    if (problem && customJsonLd !== readSchemaSettings(siteSettings.data?.settings.schema_config).custom_global_jsonld) {
      setSchemaErrors([problem]);
      return;
    }
    setSchemaErrors(result.success ? [] : result.error.issues.map((issue) =>
      `${issue.path.join(" ").replace(/_/g, " ")} — ${issue.message}`
    ));
    return result.data;
  }

  async function testSchema() {
    setSchemaTest(undefined);
    const settings = validateSchemaSettings();
    if (!settings) return;
    setTestingSchema(true);
    try {
      const results = [
        generatedResult(buildWebsiteJsonLd(settings)),
        generatedResult(buildOrganizationJsonLd(settings)),
        customResult("Custom global JSON-LD", validateJsonLd(settings.custom_global_jsonld))
      ];
      let title = "Homepage";
      if (schemaPost.startsWith("page:")) {
        const row = audit.data?.pages.find(page => page.id === Number(schemaPost.slice(5)));
        if (!row) throw new Error("Page not found. Reload and retry.");
        title = row.title;
        const check = buildPageJsonLd(pageSchemaTarget(row), settings);
        results.push(...check.entries.filter(node => node !== check.custom.parsed).map(generatedResult), customResult("Custom page JSON-LD", check.custom));
        if (check.disabled || row.status !== "published") results.push({ label: "Public output", note: check.disabled ? "Disabled for this page" : "Draft preview only" });
      } else if (schemaPost) {
        const { post } = await adminFetch<{ post: PostDetail & { status: string } }>(`/api/admin/posts/${encodeURIComponent(schemaPost)}`);
        title = post.title;
        const check = buildPostJsonLd(post, settings);
        results.push(...check.entries.filter(node => node !== check.custom.parsed).map(generatedResult), customResult("Custom post JSON-LD", check.custom));
        results.push(...check.warnings.map(note => ({ label: "Generation warning", note })));
        if (check.disabled || post.status !== "published") results.push({ label: "Public output", note: check.disabled ? "Disabled for this post" : "Draft preview only" });
      }
      setSchemaTest({ title, results });
    } catch (err) {
      setSchemaErrors([err instanceof Error ? err.message : "Could not test the selected schema."]);
    } finally {
      setTestingSchema(false);
    }
  }

  async function saveSchema(e: FormEvent) {
    e.preventDefault();
    const settings = validateSchemaSettings();
    if (!settings) return;
    try {
      await adminFetch("/api/admin/seo/schema", {
        method: "PUT",
        body: JSON.stringify(settings)
      });
      siteSettings.reload();
      audit.reload();
      setMessage({ text: "Site identity, social defaults and schema settings saved. Inheriting content updates without a resave." });
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not save schema settings.", error: true });
    }
  }

  function validateRobots() {
    const lines = robotsContent.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    const hasUa = lines.some((l) => /^user-agent\s*:/i.test(l));
    const hasSitemap = lines.some((l) => /^sitemap\s*:/i.test(l));
    if (!hasUa) {
      setRobotsValidation("Error: Missing 'User-agent:' directive.");
    } else if (!hasSitemap) {
      setRobotsValidation("Valid syntax (Tip: add 'Sitemap: ...' for faster discovery).");
    } else {
      setRobotsValidation("Valid robots.txt syntax with User-agent and Sitemap directives.");
    }
  }

  async function saveRobots(e: FormEvent) {
    e.preventDefault();
    validateRobots();
    try {
      await adminFetch("/api/admin/seo/robots", {
        method: "PUT",
        body: JSON.stringify({ content: robotsContent })
      });
      siteSettings.reload(); sitemapData.reload();
      setMessage({ text: "Robots.txt saved." });
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not save robots.txt.", error: true });
    }
  }

  async function saveRedirect(e: FormEvent) {
    e.preventDefault();
    try {
      if (editingRedirectId) {
        await adminFetch(`/api/admin/redirects/${editingRedirectId}`, {
          method: "PUT",
          body: JSON.stringify({ old_path: oldPath, new_path: newPath, status_code: statusCode, is_active: redirectActive })
        });
        setMessage({ text: "Redirect updated." });
      } else {
        await adminFetch("/api/admin/redirects", {
          method: "POST",
          body: JSON.stringify({ old_path: oldPath, new_path: newPath, status_code: statusCode, is_active: redirectActive })
        });
        setMessage({ text: "Redirect created." });
      }
      setEditingRedirectId(null);
      setOldPath("");
      setNewPath("");
      setStatusCode(301);
      setRedirectActive(true);
      redirects.reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not save redirect.", error: true });
    }
  }

  async function deleteRedirect(id: number) {
    await adminFetch(`/api/admin/redirects/${id}`, { method: "DELETE" });
    setMessage({ text: "Redirect deleted." });
    redirects.reload();
  }

  async function delete404(id: number) {
    await adminFetch(`/api/admin/404-logs/${id}`, { method: "DELETE" });
    notFoundLogs.reload();
  }

  const currentSchema = siteSettings.data ? readSchemaSettings(siteSettings.data.settings.schema_config) : undefined;
  const defaultSocialImageSaved=currentSchema?.default_social_image;
  const homeSeo = siteSettings.data?.settings ? readHomepageConfig(siteSettings.data.settings).seo : undefined;
  const homeRow = homeSeo ? listingAuditRow(0, "Homepage", "", homepageListingFields(homeSeo,siteSettings.data?.settings["listing_seo:homepage:0"]),undefined,defaultSocialImageSaved) : undefined;
  const schemaAuditItems: AuditItem[] = [
    ...(homeRow ? [homeRow] : []),
    ...(audit.data?.posts ?? []).map((p) => ({ ...p, kind: "Post" as const })),
    ...(audit.data?.pages ?? []).map((p) => ({ ...p, kind: "Page" as const }))
  ];
  const allAuditItems: AuditItem[] = [
    ...schemaAuditItems,
    ...(homeSeo ? [listingAuditRow(0, "Blog", "", blogListingFields(homeSeo,siteSettings.data?.settings["listing_seo:blog:0"]),undefined,defaultSocialImageSaved)] : []),
    ...(audit.data?.categories ?? []).map(c => listingAuditRow(c.id, "Category", c.slug, archiveSeoFields("category", c.slug, c), c.post_count,defaultSocialImageSaved)),
    ...(audit.data?.tags ?? []).map(t => listingAuditRow(t.id, "Tag", t.slug, archiveSeoFields("tag", t.slug, t), t.post_count,defaultSocialImageSaved)),
    ...(audit.data?.authors ?? []).map(a => ({ ...listingAuditRow(a.id, "Author", String(a.id), authorSeoFields(a), a.post_count,defaultSocialImageSaved), author_name: a.name, profile_bio: a.bio })),
    ...(audit.data?.forms ?? []).map(f => listingAuditRow(f.id, "Form", f.slug, formSeoFields(f),undefined,defaultSocialImageSaved))
  ];
  const sitemapPostSlugs = new Set(sitemapData.data?.posts?.map(p => p.slug));
  const sitemapPageSlugs = new Set(sitemapData.data?.pages?.map(p => p.slug));
  const sitemapCategorySlugs = new Set(sitemapData.data?.categories?.map(p => p.slug));
  const sitemapTagSlugs = new Set(sitemapData.data?.tags?.map(p => p.slug));
  const sitemapAuthorIds = new Set(sitemapData.data?.authors?.map(a => String(a.id)));
  const globalSchemaPreview = currentSchema ? [buildWebsiteJsonLd(currentSchema), buildOrganizationJsonLd(currentSchema)] : [];

  return (
    <div className="cf-workspace cf-seo-workspace">
      <AdminPageHeader
        title="SEO Management"
        description="Review content SEO, search settings and broken links."
      />
      {message && <AdminFeedback message={message} />}

      <nav className="cf-filter-tabs cf-seo-tabs" aria-label="SEO tools">
        {([
          ["analyzer", "SEO Analyzer"],
          ["schema", "SEO & Structured Data"],
          ["sitemap", "XML Sitemap"],
          ["robots", "Robots.txt"],
          ["redirects", "Redirects & 404s"],
          ["linking", "Internal Linking"]
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className="cf-button cf-button-small cf-filter-tab"
            aria-current={tab === key ? "page" : undefined}
            onClick={() => {
              router.replace("/admin/seo?tab=" + key, { scroll: false });
              setMessage(undefined);
            }}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === "analyzer" && (
        <section className="cf-panel" aria-busy={audit.loading}>
          <AdminPanelHeader title="Content SEO Analyzer (0–100)" icon="seo" />
          <AdminResult {...audit} empty="No public content to analyze" icon="seo">
            {allAuditItems.length > 0 && (
              <div className="cf-panel-body">
                {allAuditItems.map((item) => {
                  const kind = item.kind.toLowerCase() as ContentKind;
                  const path = seoPublicPath(kind, item.slug);
                  const rowKey = `${item.kind}-${item.id}`;
                  const expanded = selectedAuditId === rowKey;
                  const analyzedItem = kind==="author" && expanded && authorDraft ? {...item,...listingAuditRow(item.id,"Author",item.slug,authorSeoFields({id:item.id,name:item.author_name??item.title,bio:item.profile_bio,avatar_url:item.featured_image,seo_controls:authorDraft}),item.post_count,defaultSocialImageSaved)} : item;
                  const analyze = (observation?: SeoObservation) => {
                    const schemaPreview: Record<string, unknown>[] = [...globalSchemaPreview];
                    const saved = currentSchema ?? readSchemaSettings(undefined);
                    const postSchema = item.kind === "Post" ? buildPostJsonLd(item as unknown as PostDetail, saved) : undefined;
                    const pageSchema = item.kind === "Page" ? buildPageJsonLd(pageSchemaTarget(item), saved) : undefined;
                    const generated = postSchema ?? pageSchema;
                    if (generated) schemaPreview.push(...generated.entries);
                    if (kind === "author" && item.author_name) schemaPreview.push(buildAuthorProfileJsonLd({ id: item.id, name: item.author_name, bio: item.profile_bio, avatar_url: item.featured_image }));
                    return analyzeSavedSeo({ ...analyzedItem, custom_schema_json: undefined }, kind, {
                      observation, schemaPreview, globalSchemaJson: currentSchema?.custom_global_jsonld,
                      defaultSocialImage:defaultSocialImageSaved, globalIndexEnabled: siteSettings.data?.settings.seo_robots_index !== false, siteTitle: String(siteSettings.data?.settings.site_title ?? ""),
                      schemaGeneration: generated ? { disabled: generated.disabled, error: generated.disabled ? undefined : generated.custom.error, warnings: generated.disabled ? undefined : generated.warnings } : undefined,
                      postCount: item.post_count,
                      robotsTxt: siteSettings.data ? String(siteSettings.data.settings.robots_txt ?? "") : undefined,
                      redirectConfigured: !!analyzedItem.seo_options?.redirect || hasActiveSeoRedirect(redirects.data?.items,path),
                      sitemapListed: !sitemapData.data ? undefined : kind === "homepage" ? sitemapData.data?.homepage !== false&&sitemapData.data?.allowIndex !== false : kind === "blog" ? sitemapData.data?.blog !== false&&sitemapData.data?.allowIndex !== false : sitemapData.data ? kind === "post" ? sitemapPostSlugs.has(item.slug) : kind === "page" ? sitemapPageSlugs.has(item.slug) : kind === "category" ? sitemapCategorySlugs.has(item.slug) : kind === "tag" ? sitemapTagSlugs.has(item.slug) : kind === "author" ? sitemapAuthorIds.has(item.slug) : undefined : undefined,
                    });
                  };
                  const res = expanded ? analyze() : analyzeSavedSeo(item, kind, {
                    defaultSocialImage:defaultSocialImageSaved, globalIndexEnabled: siteSettings.data?.settings.seo_robots_index !== false,
                    siteTitle: String(siteSettings.data?.settings.site_title ?? ""),
                    postCount: item.post_count,
                    robotsTxt: siteSettings.data ? String(siteSettings.data.settings.robots_txt ?? "") : undefined,
                    redirectConfigured: !!item.seo_options?.redirect || hasActiveSeoRedirect(redirects.data?.items,path)
                  });

                  return (
                    <div key={rowKey} className="cf-panel cf-seo-card">
                      <div className="cf-panel-body cf-seo-audit-row">
                        <div>
                          <div className="cf-seo-inline">
                            <span className="cf-badge">{item.kind}</span>
                            <strong>{item.title}</strong>
                            <AdminStatus value={item.status} />
                          </div>
                          <div className="cf-field-hint cf-seo-metrics">
                            {res.unavailable ?? `${res.profile} · ${res.checks.filter(check => check.group === "content" && check.weight > 0 && check.status !== "na").length} scored content checks${item.status === "published" ? "" : " · Pre-publish"}`}
                          </div>
                        </div>
                        <div className="cf-seo-inline">
                          <span>Score: <AdminSeoScore score={res.score} unavailable={res.unavailable}/></span>
                          {res.checks.length > 0 && <button
                            type="button"
                            className="cf-button cf-button-small"
                            onClick={() => {setAuthorDraft(undefined);setSelectedAuditId(expanded ? null : rowKey)}}
                          >
                            {expanded ? "Hide Checks" : "Inspect"}
                          </button>}
                          {item.kind === "Post" ? (
                            <Link href={`/admin/post-editor?id=${item.id}`} className="cf-button cf-button-small cf-button-primary">
                              Fix in Editor
                            </Link>
                          ) : (
                            <Link href={kind === "homepage" || kind === "blog" ? "/admin/homepage" : kind === "page" ? `/admin/pages?find=${item.id}` : kind === "category" ? "/admin/categories" : kind === "tag" ? "/admin/tags" : kind === "author" ? "/admin/authors" : "/admin/forms"} className="cf-button cf-button-small cf-button-primary">
                              {kind === "page" ? "Edit Page" : "Edit Content"}
                            </Link>
                          )}
                        </div>
                      </div>
                      {expanded && (
                        <div className="cf-panel-body cf-seo-checks">
                          {kind === "author" && role === "admin" && <ListingSeoControlsPanel key={rowKey} kind="author" contentId={item.id} onDraft={setAuthorDraft} onSaved={()=>{audit.reload();sitemapData.reload()}} />}
                          <GoogleSearchSnippetPreview key={rowKey} kind={kind} preferredPostId={kind==="homepage"&&siteSettings.data?readHomepageConfig(siteSettings.data.settings).hero.postId:undefined} title={analyzedItem.title} metaTitle={analyzedItem.meta_title}
                            metaDescription={analyzedItem.meta_description} slug={analyzedItem.slug} excerpt={analyzedItem.excerpt} contentHtml={analyzedItem.content_html}
                            path={path} canonical={analyzedItem.canonical_url||analyzedItem.seo_options?.canonicalUrl}
                            websiteName={currentSchema?.website_name} defaultSocialImage={defaultSocialImageSaved} siteTitle={String(siteSettings.data?.settings.site_title??"")} favicon={typeof siteSettings.data?.settings.favicon_url==="string"?siteSettings.data.settings.favicon_url:undefined}
                            keyword={analyzedItem.focus_keyword} featuredImage={analyzedItem.featured_image} socialImage={analyzedItem.og_image}
                            noindex={siteSettings.data?.settings.seo_robots_index===false||/\b(noindex|none)\b/i.test(analyzedItem.robots_meta||"")}
                            noSnippet={analyzedItem.seo_options?.noSnippet||/\bnosnippet\b/i.test(analyzedItem.robots_meta||"")}
                            maxSnippet={analyzedItem.seo_options?.maxSnippet} hideImage={analyzedItem.seo_options?.maxImagePreview==="none"||analyzedItem.seo_options?.noImageIndex||/\bnoimageindex\b/i.test(analyzedItem.robots_meta||"")}/>
                          <AdminSeoReport report={res} publishedPath={item.status === "published" ? path : undefined} observe={analyze} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </AdminResult>
        </section>
      )}

      {tab === "schema" && (
        <section className="cf-panel">
          <AdminPanelHeader title="SEO & Structured Data" icon="seo" />
          <div className="cf-panel-body cf-form-stack">
            <p className="cf-field-hint">Automatic is the default. Update the site-wide defaults here; inheriting content updates without editing each item. Use a content editor only for overrides or to turn off its markup.</p>
            <div><button type="button" className="cf-button cf-button-small" aria-expanded={showSchemaHealth} onClick={() => setShowSchemaHealth(v => !v)}>{showSchemaHealth ? "Hide schema health" : "Show schema health"}</button></div>
            {showSchemaHealth && <div className="cf-form-stack">
              <p className="cf-field-hint">Generation status uses saved content and global settings. It does not mean the live page was inspected.</p>
              {audit.error && <div role="alert">{audit.error}</div>}
              {!!audit.data?.schema_failures?.length && <details>
                <summary>Recent rejected schema changes</summary>
                <ul>{audit.data.schema_failures.map((failure, index) => <li key={failure.created_at + "-" + index}>
                  {failure.entity_type === "schema_global" ? "Global defaults" : failure.entity_type === "schema_page" ? "Page" : "Post"} · {failure.entity_id} · {new Date(failure.created_at).toLocaleString()} · {failure.message}
                </li>)}</ul>
              </details>}
              <div className="cf-actions">
                <button type="button" className="cf-button cf-button-small" onClick={audit.reload}>Reload saved data</button>
                <button type="button" className="cf-button cf-button-small" disabled={schemaHealthPage === 0} onClick={() => setSchemaHealthPage(v => v - 1)}>Previous</button>
                <button type="button" className="cf-button cf-button-small" disabled={(schemaHealthPage + 1) * 20 >= schemaAuditItems.length} onClick={() => setSchemaHealthPage(v => v + 1)}>Next</button>
              </div>
              {schemaAuditItems.slice(schemaHealthPage * 20, (schemaHealthPage + 1) * 20).map(item => {
                const settings = currentSchema ?? readSchemaSettings(undefined);
                const result = item.kind === "Post" ? buildPostJsonLd(item as unknown as PostDetail, settings) : item.kind === "Page" ? buildPageJsonLd(pageSchemaTarget(item), settings) : undefined;
                const state = !result ? "Shared website markup" : result.disabled ? "Disabled" : !result.custom.valid ? "Custom markup blocked" : !result.entries.length ? "Needs review" : item.status !== "published" ? "Draft preview" : "Generated output ready";
                return <div key={item.kind + "-" + item.id} className="cf-seo-inline">
                  <strong>{item.title}</strong><span className="cf-badge">{state}</span>
                  {result?.custom.error && <span className="cf-field-hint">{result.custom.error}</span>}
                  {item.kind !== "Homepage" && <Link href={item.kind === "Post" ? "/admin/post-editor?id=" + item.id : "/admin/pages"}>Open editor</Link>}
                  <button type="button" className="cf-button cf-button-small" onClick={() => {
                    setSchemaTest(undefined); setSchemaPost(item.kind === "Page" ? "page:" + item.id : item.kind === "Post" ? String(item.id) : "");
                  }}>Select for test</button>
                </div>;
              })}
            </div>}
          </div>
          {schemaStatus === "ready" ? <form onSubmit={saveSchema} className="cf-panel-body cf-form">
            <section className="cf-panel" aria-label="Site Identity & Social Defaults">
              <AdminPanelHeader title="Site Identity & Social Defaults" icon="seo" />
              <div className="cf-panel-body cf-form-stack">
                <div className="cf-seo-identity-fields">
                  <label className="cf-field"><span className="cf-field-label">Website Type</span>
                    <select className="cf-select" value={websiteType} onChange={e=>setWebsiteType(e.target.value as SchemaSettings["website_type"])}>
                      <option value="personal_blog">Personal Blog</option><option value="community_news">Community Blog / News Site</option>
                      <option value="personal_portfolio">Personal Portfolio</option><option value="small_business">Small Business Site</option>
                      <option value="webshop">Webshop</option><option value="other_personal">Other Personal Website</option><option value="other_business">Other Business Website</option>
                    </select><small className="cf-field-hint">Selects Person or Organization structured data and the article publisher identity.</small>
                  </label>
                  <label className="cf-field"><span className="cf-field-label">Website Name</span><input className="cf-input" maxLength={160} value={websiteName} placeholder={orgName} onChange={e=>setWebsiteName(e.target.value)}/><small className="cf-field-hint">Search and social site identity. Blank inherits the person/organization name. Page titles remain unchanged.</small></label>
                  <label className="cf-field"><span className="cf-field-label">Website Alternate Name</span><input className="cf-input" maxLength={160} value={alternateName} onChange={e=>setAlternateName(e.target.value)}/><small className="cf-field-hint">Optional acronym or shorter site name.</small></label>
                  <label className="cf-field"><span className="cf-field-label">Person / Organization Name</span><input className="cf-input" maxLength={160} required value={orgName} onChange={e=>setOrgName(e.target.value)}/></label>
                </div>
                <div className="cf-seo-identity-images">
                  <div><AdminImageUploadField id="seo-google-logo" label="Logo for Google" value={orgLogo} onChange={setOrgLogo} folder="SEO" previewMode="contain" required/><small className="cf-field-hint">Use a crawlable square image, at least 112 × 112 pixels. For personal sites it is the person&apos;s image.</small></div>
                  <div><AdminImageUploadField id="seo-default-social-image" label="Default Social Share Image" value={defaultSocialImage} onChange={setDefaultSocialImage} folder="SEO"/><small className="cf-field-hint">Recommended 1200 × 630 pixels. Used only when there is no individual share image or featured image.</small></div>
                </div>
                <small className="cf-field-hint">Google may choose a different site name or image; these settings provide the preferred structured data.</small>
              </div>
            </section>
            <h3 className="cf-field-label">Content Schema Defaults</h3>
            <div className="cf-form-grid">
              <label className="cf-field">
                <span className="cf-field-label">Default Post Schema Type</span>
                <select aria-label="Default Post Schema Type" className="cf-select" value={defaultPostSchema} onChange={(e) => setDefaultPostSchema(e.target.value)}>
                  <option value="BlogPosting">BlogPosting</option>
                  <option value="Article">Article</option>
                  <option value="NewsArticle">NewsArticle</option>
                </select>
              </label>
              <label className="cf-field">
                <span className="cf-field-label">Default Person / Author Name</span>
                <input className="cf-input" value={personName} onChange={(e) => setPersonName(e.target.value)} />
              </label>
              <label className="cf-field">
                <span className="cf-field-label">Person Profile URL</span>
                <input className="cf-input" value={personUrl} onChange={(e) => setPersonUrl(e.target.value)} />
              </label>
            </div>
            <div className="d-flex flex-wrap gap-4 mt-3">
              <label className="cf-checkbox">
                <input type="checkbox" checked={enableBreadcrumb} onChange={(e) => setEnableBreadcrumb(e.target.checked)} />
                <span>Enable BreadcrumbList Schema</span>
              </label>
              <label className="cf-checkbox">
                <input type="checkbox" checked={enableWebsiteSearch} onChange={(e) => setEnableWebsiteSearch(e.target.checked)} />
                <span>Enable WebSite SearchAction Schema</span>
              </label>
            </div>
            <div className="cf-field mt-3">
              <label htmlFor="cf-global-jsonld" className="cf-field-label">Custom Global JSON-LD (Optional)</label>
              <AdminMonacoEditor id="cf-global-jsonld" label="Custom Global JSON-LD (Optional)" language="json"
                rows={6} placeholder='{"@context":"https://schema.org","@type":"Person","name":"..."}'
                value={customJsonLd} onChange={setCustomJsonLd} />
            </div>
            <div className="cf-actions mt-3">
              <button type="submit" className="cf-button cf-button-primary">
                Save Schema Settings
              </button>
            </div>
            <div className="cf-field mt-3">
              <label htmlFor="cf-schema-preview-target" className="cf-field-label">Page to test</label>
              <select id="cf-schema-preview-target" className="cf-select" disabled={testingSchema} value={schemaPost} onChange={(e) => {
                setSchemaPost(e.target.value);
                setSchemaTest(undefined);
                setSchemaErrors([]);
              }}>
                <option value="">Homepage</option>
                {audit.data?.posts.map(post => (
                  <option key={"post:" + post.id} value={post.id}>Post: {post.title}{post.status !== "published" ? " (draft preview)" : ""}</option>
                ))}
                {audit.data?.pages.map(page => (
                  <option key={"page:" + page.id} value={"page:" + page.id}>Page: {page.title}{page.status !== "published" ? " (draft preview)" : ""}</option>
                ))}
              </select>
              <p className="cf-field-hint">The test uses current form values and saved content. Results show CMS validation.</p>
              {audit.error && <p className="cf-field-hint">Could not load posts. <button type="button" className="cf-button cf-button-small" onClick={audit.reload}>Retry</button></p>}
            </div>
            <div className="cf-actions">
              <button type="button" className="cf-button" disabled={testingSchema} onClick={testSchema}>
                {testingSchema ? "Testing…" : "Test Schema"}
              </button>
            </div>
            {schemaErrors.length > 0 && <ul role="alert" className="mb-0">
              {schemaErrors.map((error) => <li key={error}>{error}</li>)}
            </ul>}
            {schemaTest && <div className="cf-form" aria-live="polite">
              <h3 className="cf-field-label mb-0">Test results for {schemaTest.title}</h3>
              {schemaTest.results.map(({ label, data, errors, note }) => (
                <div className="cf-field" key={label}>
                  <div className="d-flex flex-wrap align-items-center gap-2">
                    <strong className="cf-field-label">{label}</strong>
                    <AdminStatus value={errors?.length ? "inactive" : data ? "active" : "skipped"}
                      label={errors?.length ? "Validation error" : data ? (errors ? "Passed" : "Valid JSON-LD structure") : note} />
                  </div>
                  {errors?.length ? <ul className="mb-0">{errors.map((error) => <li key={error}>{error}</li>)}</ul> : null}
                  {data && <details>
                    <summary>View JSON-LD</summary>
                    <textarea className="cf-textarea" aria-label={`${label} JSON-LD preview`} readOnly rows={6} value={JSON.stringify(data, null, 2)} />
                  </details>}
                </div>
              ))}
            </div>}
          </form> : <div className="cf-panel-body" role="status">
            {schemaStatus === "loading" ? "Loading schema settings..." : <>Could not load schema settings. <button type="button" className="cf-button cf-button-small" onClick={() => window.location.reload()}>Retry</button></>}
          </div>}
        </section>
      )}

      {tab === "sitemap" && (
        <section className="cf-panel">
          <AdminPanelHeader title="XML Sitemaps & Index" icon="seo" />
          <div className="cf-panel-body">
            <p className="cf-field-hint">
              Sitemaps update automatically and exclude noindex URLs, non-preferred canonicals, redirects, empty category/tag archives and URLs blocked for Googlebot by robots.txt.
            </p>
            <div className="cf-seo-sitemap-grid mt-3">
              {[
                { label: "Sitemap Index", url: "/sitemap-index.xml", count: "All sitemaps" },
                { label: "Unified XML Sitemap", url: "/sitemap.xml", count: "Combined" },
                { label: "Posts Sitemap", url: "/sitemaps/posts.xml", count: `${sitemapData.data?.posts.length ?? 0} URLs` },
                { label: "Pages Sitemap", url: "/sitemaps/pages.xml", count: `${sitemapData.data?.pages.length ?? 0} URLs` },
                { label: "Categories Sitemap", url: "/sitemaps/categories.xml", count: `${sitemapData.data?.categories.length ?? 0} URLs` },
                { label: "Tags Sitemap", url: "/sitemaps/tags.xml", count: `${sitemapData.data?.tags.length ?? 0} URLs` },
                { label: "Authors Sitemap", url: "/sitemaps/authors.xml", count: `${sitemapData.data?.authors?.length ?? 0} URLs` },
                { label: "Image Sitemap", url: "/sitemaps/images.xml", count: `${sitemapData.data?.posts.length ?? 0} images` }
              ].map((s) => (
                <div key={s.url} className="cf-panel cf-seo-sitemap-card">
                  <div className="cf-panel-body cf-seo-sitemap-row">
                    <div>
                      <strong>{s.label}</strong>
                      <div className="cf-field-hint">{s.url} &middot; {s.count}</div>
                    </div>
                    <a href={s.url} target="_blank" rel="noopener noreferrer" className="cf-button cf-button-small">
                      Open XML
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {tab === "robots" && (
        <section className="cf-panel">
          <AdminPanelHeader title="Robots.txt Management" icon="seo" />
          <form onSubmit={saveRobots} className="cf-panel-body cf-form">
            <div className="cf-actions mb-2">
              <button
                type="button"
                className="cf-button cf-button-small"
                onClick={() =>
                  setRobotsContent(
                    "User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api\nSitemap: http://localhost:3000/sitemap.xml"
                  )
                }
              >
                Insert Standard Allow Rules
              </button>
              <button
                type="button"
                className="cf-button cf-button-small"
                onClick={() => setRobotsContent("User-agent: *\nDisallow: /")}
              >
                Block All Crawlers
              </button>
              <a href="/robots.txt" target="_blank" rel="noopener noreferrer" className="cf-button cf-button-small">
                View Live /robots.txt
              </a>
            </div>
            <div className="cf-field">
              <label htmlFor="cf-robots-code" className="cf-field-label">Robots.txt Rules</label>
              <AdminMonacoEditor id="cf-robots-code" label="Robots.txt Rules" language="robots" rows={8} value={robotsContent} onChange={setRobotsContent} />
            </div>
            {robotsValidation && <p className="cf-field-hint">{robotsValidation}</p>}
            <div className="cf-actions mt-3">
              <button type="button" className="cf-button" onClick={validateRobots}>
                Validate Rules
              </button>
              <button type="submit" className="cf-button cf-button-primary">
                Save Robots.txt
              </button>
            </div>
          </form>
        </section>
      )}

      {tab === "redirects" && (
        <>
          <section className="cf-panel">
            <AdminPanelHeader title={editingRedirectId ? "Edit Redirect" : "Create 301 / 302 Redirect"} icon="seo" />
            <form onSubmit={saveRedirect} className="cf-panel-body cf-form">
              <div className="cf-form-grid">
                <label className="cf-field">
                  <span className="cf-field-label">Old URL Path</span>
                  <input className="cf-input" required placeholder="/old-article" value={oldPath} onChange={(e) => setOldPath(e.target.value)} />
                </label>
                <label className="cf-field">
                  <span className="cf-field-label">New URL Path</span>
                  <input className="cf-input" required placeholder="/blog/new-article" value={newPath} onChange={(e) => setNewPath(e.target.value)} />
                </label>
                <label className="cf-field">
                  <span className="cf-field-label">Redirect Type</span>
                  <select className="cf-select" value={statusCode} onChange={(e) => setStatusCode(Number(e.target.value) as 301 | 302)}>
                    <option value={301}>301 Permanent</option>
                    <option value={302}>302 Temporary</option>
                  </select>
                </label>
                <label className="cf-checkbox align-self-end">
                  <input type="checkbox" checked={redirectActive} onChange={(e) => setRedirectActive(e.target.checked)} />
                  <span>Active</span>
                </label>
              </div>
              <div className="cf-actions mt-3">
                <button type="submit" className="cf-button cf-button-primary">
                  {editingRedirectId ? "Update Redirect" : "Add Redirect"}
                </button>
                {editingRedirectId && (
                  <button
                    type="button"
                    className="cf-button"
                    onClick={() => {
                      setEditingRedirectId(null);
                      setOldPath("");
                      setNewPath("");
                    }}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </section>

          <section className="cf-panel mt-4" aria-busy={redirects.loading}>
            <AdminPanelHeader title="Active Redirects & Chain Detection" icon="seo" />
            <AdminResult {...redirects} empty="No redirects configured" icon="seo">
              {(redirects.data?.items.length ?? 0) > 0 && (
                <AdminTable
                  label="Redirects" searchFields={["old_path","new_path"]} filter={{ label: "Type", value: (item) => String(item.status_code) }}
                  rows={redirects.data!.items}
                  columns={[
                    { title: "Old URL", layout: "wide", cell: (r) => <code>{r.old_path}</code> },
                    {
                      title: "New URL",
                      layout: "wide",
                      cell: (r) => (
                        <>
                          <code>{r.new_path}</code>
                          {r.has_chain ? <span className="cf-field-hint d-block" style={{ color: "#b45309" }}>Warning: Redirect chain detected</span> : null}
                        </>
                      )
                    },
                    { title: "Type", cell: (r) => `${r.status_code}` },
                    { title: "Hits", cell: (r) => `${r.hits}` },
                    { title: "Status", cell: (r) => <AdminStatus value={r.is_active ? "active" : "inactive"} /> },
                    {
                      title: "Actions",
                      layout: "actions",
                      cell: (r) => (
                        <div className="cf-actions">
                          <button
                            type="button"
                            className="cf-button cf-button-small"
                            onClick={() => {
                              setEditingRedirectId(r.id);
                              setOldPath(r.old_path);
                              setNewPath(r.new_path);
                              setStatusCode(r.status_code === 302 ? 302 : 301);
                              setRedirectActive(r.is_active);
                            }}
                          >
                            Edit
                          </button>
                          <button type="button" className="cf-button cf-button-small cf-button-danger" onClick={() => deleteRedirect(r.id)}>
                            <AdminOutlineIcon name="trash" size={14} /> Delete
                          </button>
                        </div>
                      )
                    }
                  ]}
                />
              )}
            </AdminResult>
          </section>

          <section className="cf-panel mt-4" aria-busy={notFoundLogs.loading}>
            <AdminPanelHeader title="404 URL Monitor" icon="seo" />
            <AdminResult {...notFoundLogs} empty="No 404 errors logged" icon="seo">
              {(notFoundLogs.data?.items.length ?? 0) > 0 && (
                <AdminTable
                  label="404 Logs" searchFields={["path"]}
                  rows={notFoundLogs.data!.items}
                  columns={[
                    { title: "Missing URL", layout: "wide", cell: (n) => <code>{n.path}</code> },
                    { title: "Hits", cell: (n) => `${n.hits}` },
                    { title: "Last Seen", cell: (n) => new Date(n.last_seen_at).toLocaleString() },
                    {
                      title: "Actions",
                      layout: "actions",
                      cell: (n) => (
                        <div className="cf-actions">
                          <button
                            type="button"
                            className="cf-button cf-button-small cf-button-primary"
                            onClick={() => {
                              setEditingRedirectId(null);
                              setOldPath(n.path);
                              setNewPath("/blog");
                              setStatusCode(301);
                              window.scrollTo({ top: 0, behavior: "smooth" });
                            }}
                          >
                            Create Redirect
                          </button>
                          <button type="button" className="cf-button cf-button-small cf-button-danger" onClick={() => delete404(n.id)}>
                            Dismiss
                          </button>
                        </div>
                      )
                    }
                  ]}
                />
              )}
            </AdminResult>
          </section>
        </>
      )}

      {tab === "linking" && (
        <div className="cf-panel-grid">
          <section className="cf-panel">
            <AdminPanelHeader title="Broken Internal Links" icon="seo" />
            <div className="cf-panel-body">
              {(linking.data?.brokenLinks.length ?? 0) === 0 ? (
                <p className="cf-field-hint mb-0">No broken internal links detected across published posts & pages.</p>
              ) : (
                <AdminTable label="Broken internal links" searchFields={["sourceTitle", "brokenHref"]}
                  rows={linking.data!.brokenLinks.map((row, id) => ({ ...row, id }))}
                  columns={[
                    { title: "Source", layout: "wide", cell: (row) => <strong className="cf-cell-title">{row.sourceTitle}</strong> },
                    { title: "Missing URL", cell: (row) => <code>{row.brokenHref}</code> },
                  ]} />
              )}
            </div>
          </section>

          <section className="cf-panel">
            <AdminPanelHeader title="Orphan Pages (0 Inbound Links)" icon="seo" />
            <div className="cf-panel-body">
              {(linking.data?.orphanPosts.length ?? 0) === 0 ? (
                <p className="cf-field-hint mb-0">All published posts have inbound internal links.</p>
              ) : (
                <AdminTable label="Orphan content" searchFields={["title"]} rows={linking.data!.orphanPosts}
                  columns={[
                    { title: "Title", layout: "wide", cell: (row) => <strong className="cf-cell-title">{row.title}</strong> },
                    { title: "Actions", layout: "actions", cell: (row) => <div className="cf-row-actions">
                      <Link className="cf-button cf-button-small" href={`/admin/post-editor?id=${row.id}`}><AdminOutlineIcon name="edit" size={16} /> Edit</Link>
                    </div> },
                  ]} />
              )}
            </div>
          </section>

          <section className="cf-panel" style={{ gridColumn: "1 / -1" }}>
            <AdminPanelHeader title="Internal Link & Anchor Text Suggestions" icon="seo" />
            <div className="cf-panel-body">
              {(linking.data?.suggestions ?? []).map((item) => (
                <div key={item.postId} className="mb-3 pb-3" style={{ borderBottom: "1px solid var(--cf-border, #e5e7eb)" }}>
                  <div className="cf-seo-link-row">
                    <strong>{item.postTitle}</strong>
                    <span className="cf-field-hint">{item.inboundCount} inbound links</span>
                  </div>
                  {item.suggestions.length === 0 ? (
                    <span className="cf-field-hint">No matching link suggestions yet.</span>
                  ) : (
                    <ul className="mb-0 mt-2">
                      {item.suggestions.map((sug) => (
                        <li key={sug.targetId} className="cf-field-hint">
                          Link to <code>{sug.targetUrl}</code> ({sug.targetTitle}) — Suggested anchor: <strong>&ldquo;{sug.anchorSuggestion}&rdquo;</strong>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
