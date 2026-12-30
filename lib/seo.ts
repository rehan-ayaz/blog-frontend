import type { FaqItem, PageItem, PostDetail } from "./types";
import { parseDocument } from "htmlparser2";
import { articleSchemaTypes, isPersonalWebsite, customSchemaProblem, defaultSchemaSettings, readCustomSchema, visibleContentFaqs, type SchemaSettings } from "@/backend/src/seo-schema";
import { additionalSchemaInput, canonicalUrlInput, resolveSeoTemplate, type SeoEditorOptions } from "@/backend/src/seo-editor-options";

import { getSiteUrl } from "./site-origin";
export { getSiteUrl } from "./site-origin";
const SITE_URL = getSiteUrl();

export function buildWebsiteJsonLd(settings: SchemaSettings = defaultSchemaSettings) {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: settings.website_name || settings.org_name,
    ...(settings.website_alternate_name ? { alternateName: settings.website_alternate_name } : {}),
    url: SITE_URL,
    ...(settings.enable_website_search ? { potentialAction: {
      "@type": "SearchAction",
      target: `${SITE_URL}/?search={search_term_string}`,
      "query-input": "required name=search_term_string"
    } } : {})
  };
}

export function buildOrganizationJsonLd(settings: SchemaSettings = defaultSchemaSettings): { "@context": string; "@type": "Person" | "Organization"; name: string; url: string; logo?: string; image?: string } {
  const personal = isPersonalWebsite(settings.website_type);
  return {
    "@context": "https://schema.org",
    "@type": personal ? "Person" : "Organization",
    name: settings.org_name,
    url: SITE_URL,
    ...(personal ? { image: new URL(settings.org_logo, SITE_URL).href } : { logo: new URL(settings.org_logo, SITE_URL).href })
  };
}

export function buildAuthorProfileJsonLd(author: { id: number; name: string; bio?: string | null; avatar_url?: string | null }) {
  const url = new URL("/author/" + author.id, SITE_URL).href;
  const image = author.avatar_url ? resolveHttpUrl(author.avatar_url) : undefined;
  return {
    "@context": "https://schema.org", "@type": "ProfilePage", url,
    mainEntity: { "@type": "Person", "@id": url + "#person", name: author.name,
      ...(author.bio?.trim() ? { description: author.bio.trim() } : {}), ...(image ? { image } : {}), url },
  };
}

export function buildBreadcrumbJsonLd(items: Array<{ name: string; url: string }>) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, idx) => ({
      "@type": "ListItem",
      position: idx + 1,
      name: item.name,
      item: item.url.startsWith("http") ? item.url : `${SITE_URL}${item.url}`
    }))
  };
}

export function buildArticleJsonLd(post: PostDetail, settings: SchemaSettings = defaultSchemaSettings) {
  const path = `/blog/${encodeURIComponent(post.slug)}`;
  const url = canonicalContentUrl(post.canonical_url, path);
  const schemaType = articleSchemaTypes.find(type => type === post.schema_type) ?? settings.default_post_schema;
  const imageUrl = post.featured_image ? resolveHttpUrl(post.featured_image) : undefined;
  const description = resolveSeoTemplate(post.meta_description, post) || post.excerpt?.trim();
  return {
    "@context": "https://schema.org",
    "@type": schemaType,
    headline: post.title,
    ...(description ? { description } : {}),
    ...(imageUrl ? { image: imageUrl } : {}),
    ...(validDate(post.published_at) ? { datePublished: post.published_at } : {}),
    ...(validDate(post.updated_at) ? { dateModified: post.updated_at } : {}),
    author: {
      "@type": "Person",
      name: post.author_name || settings.person_name,
      ...(post.author_id && post.author_name ? { url: new URL("/author/" + post.author_id, SITE_URL).href } : !post.author_name ? { url: new URL(settings.person_url, SITE_URL).href } : {})
    },
    publisher: {
      "@type": isPersonalWebsite(settings.website_type) ? "Person" : "Organization",
      name: settings.org_name,
      ...(isPersonalWebsite(settings.website_type)
        ? { image: new URL(settings.org_logo, SITE_URL).href }
        : { logo: { "@type": "ImageObject", url: new URL(settings.org_logo, SITE_URL).href } })
    },
    mainEntityOfPage: {
      "@type": "WebPage",
      "@id": url
    }
  };
}

export function buildWebPageJsonLd(title: string, description: string, path: string) {
  return {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: title,
    description,
    url: `${SITE_URL}${path.startsWith("/") ? path : `/${path}`}`
  };
}

export function buildPersonJsonLd(name: string, url: string, description = "") {
  return {
    "@context": "https://schema.org",
    "@type": "Person",
    name,
    url: url.startsWith("http") ? url : `${SITE_URL}${url}`,
    ...(description ? { description } : {})
  };
}

export function validateJsonLd(raw: string): { valid: boolean; error?: string; parsed?: Record<string, unknown> } {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true };
  const parsed = readCustomSchema(trimmed);
  if (parsed) return { valid: true, parsed };
  try {
    JSON.parse(trimmed);
    return { valid: false, error: "JSON-LD must be an object with a valid @context and @type." };
  } catch {
    return { valid: false, error: "Invalid JSON syntax." };
  }
}

function resolveHttpUrl(value: string) {
  try {
    const url = new URL(value, SITE_URL);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return url.href;
  } catch {
    return undefined;
  }
}

export function serializeJsonLd(schema: Record<string, unknown>) {
  return JSON.stringify(schema).replace(/</g, "\\u003c");
}

export function getVisibleFaqs(faqs?: FaqItem[] | null) {
  return visibleContentFaqs(faqs);
}

export function getPostFaqs(post: Pick<PostDetail, "faqs">) {
  return getVisibleFaqs(post.faqs);
}

function validDate(v: unknown): v is string {
  return typeof v === "string" && !!v.trim() && Number.isFinite(Date.parse(v));
}

function getVideoSource(html: string) {
  type Node = ReturnType<typeof parseDocument>["children"][number];
  const walk = (nodes: Node[], inVideo = false): { contentUrl: string } | { embedUrl: string } | undefined => {
    for (const n of nodes) {
      if (!("attribs" in n) || ["script","style","template"].includes(n.name) || "hidden" in n.attribs) continue;
      const src = n.attribs.src && resolveHttpUrl(n.attribs.src);
      if (src && (n.name === "video" || inVideo && n.name === "source")) return { contentUrl: src };
      if (src && n.name === "iframe") {
        const url = new URL(src);
        if ((["www.youtube.com", "www.youtube-nocookie.com", "youtube.com"].includes(url.hostname) && url.pathname.startsWith("/embed/")) ||
            (url.hostname === "player.vimeo.com" && url.pathname.startsWith("/video/"))) return { embedUrl: src };
      }
      const nested = walk(n.children, inVideo || n.name === "video");
      if (nested) return nested;
    }
  };
  return walk(parseDocument(html).children);
}

function contentCustom(raw: string, kind: "page" | "post") {
  const problem = customSchemaProblem(raw, kind);
  return problem ? { valid: false, error: problem } : validateJsonLd(raw);
}

type JsonLd = Record<string, unknown>;
type Candidate = JsonLd | null | undefined;
function canonicalContentUrl(value: string | undefined, path: string) {
  const parsed = canonicalUrlInput.safeParse(value || "");
  return resolveHttpUrl(parsed.success && parsed.data ? parsed.data : path) ?? SITE_URL;
}

function schemaWithExtensions(entries: JsonLd[], options: SeoEditorOptions | undefined, url: string, custom?: JsonLd) {
  const types = new Set(entries.flatMap(item => [item["@type"]].flat()).map(type => String(type).split("/").at(-1)));
  const extensions: JsonLd[] = [];
  let primary: JsonLd | undefined;
  for (const candidate of options?.schemas ?? []) {
    const parsed = additionalSchemaInput.safeParse(candidate);
    if (!parsed.success || types.has(parsed.data.type)) continue;
    const schema = parsed.data;
    const entity = {
      "@context": "https://schema.org", "@type": schema.type, "@id": url + "#" + schema.type.toLowerCase(),
      name: schema.name, description: schema.description, url,
      ...(schema.type === "Service" ? { provider: { "@type": "Organization", name: schema.provider } } :
        { brand: { "@type": "Brand", name: schema.brand }, image: resolveHttpUrl(schema.image) }),
    };
    extensions.push(entity);
    types.add(schema.type);
    if (options?.primarySchema === schema.type) primary = entity;
  }
  const duplicateCustom = !!custom && [custom["@type"]].flat().some(type => types.has(String(type).split("/").at(-1)));
  if (primary && entries.length && entries[0]) {
    entries[0] = { ...entries[0], mainEntity: { "@id": primary["@id"] } };
  }
  entries.push(...extensions);
  if (custom && !duplicateCustom) entries.push(custom);
  return duplicateCustom;
}

function allowedEntries(items: Candidate[]) {
  return items.filter((item): item is JsonLd => !!item && !validateGeneratedSchema(item).some(error => !/Publication date is missing/.test(error)));
}

export function buildPostJsonLd(post: PostDetail & { status?: string }, settings: SchemaSettings = defaultSchemaSettings) {
  const article = buildArticleJsonLd(post, settings);
  const source = post.schema_type === "VideoObject" || (!post.schema_type || post.schema_type === "Automatic") && post.post_format === "video"
    ? getVideoSource(post.content_html ?? "") : undefined;
  const video = source && article.image && article.datePublished && article.description ? {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: article.headline,
    description: article.description,
    thumbnailUrl: [article.image],
    uploadDate: article.datePublished,
    ...source,
  } : null;
  const breadcrumb = settings.enable_breadcrumb ? buildBreadcrumbJsonLd([
    { name: "Home", url: "/" },
    ...(post.category_name && post.category_slug
      ? [{ name: post.category_name, url: `/category/${encodeURIComponent(post.category_slug)}` }]
      : []),
    { name: post.seo_options?.breadcrumbTitle || post.title, url: `/blog/${encodeURIComponent(post.slug)}` }
  ]) : null;
  const faq = buildFaqJsonLd(getPostFaqs(post));
  const custom = contentCustom(post.custom_schema_json ?? "", "post");
  const disabled = post.schema_type === "Disabled";
  const entries = disabled ? [] : allowedEntries([article, video, breadcrumb, faq]);
  const autoVideoRequested = post.schema_type === "VideoObject" || ((!post.schema_type || post.schema_type === "Automatic") && post.post_format === "video");
  const warnings = autoVideoRequested && !video ? ["Video schema needs a playable video source, thumbnail, description and publication date. Article schema is still generated."] : [];
  if (!disabled && schemaWithExtensions(entries, post.seo_options, article.mainEntityOfPage["@id"], custom.parsed)) {
    warnings.push("A matching template already supplies this custom schema type.");
  }
  return {
    article, video, breadcrumb, faq, custom, entries, disabled, warnings,
    publicEntries: post.status && post.status !== "published" ? [] : entries,
  };
}

type PageSchemaContent = Pick<PageItem, "title" | "slug"> & Partial<Omit<PageItem, "title" | "slug">>;
export function buildPageJsonLd(page: PageSchemaContent, settings: SchemaSettings = defaultSchemaSettings) {
  const path = "/" + encodeURIComponent(page.slug);
  const inferred = page.slug === "about" || page.slug === "about-us" ? "AboutPage" : page.slug === "contact" || page.slug === "contact-us" ? "ContactPage" : "WebPage";
  const override = ["WebPage", "AboutPage", "ContactPage"].find(type => type === page.schema_type);
  const url = canonicalContentUrl(page.seo_options?.canonicalUrl, path);
  const image = page.featured_image && resolveHttpUrl(page.featured_image);
  const main = {
    "@context": "https://schema.org",
    "@type": override ?? inferred,
    "@id": url + "#webpage",
    name: page.title.trim(),
    url,
    isPartOf: { "@type": "WebSite", url: SITE_URL },
    ...(resolveSeoTemplate(page.meta_description, page) ? { description: resolveSeoTemplate(page.meta_description, page) } : {}),
    ...(image ? { primaryImageOfPage: { "@type": "ImageObject", contentUrl: image } } : {}),
    ...(validDate(page.updated_at) ? { dateModified: page.updated_at } : {}),
  };
  const breadcrumb = settings.enable_breadcrumb && page.template !== "landing" ? buildBreadcrumbJsonLd([
    { name: "Home", url: "/" },
    ...(page.ancestors ?? []).map(item => ({ name: item.title, url: "/" + encodeURIComponent(item.slug) })),
    { name: page.seo_options?.breadcrumbTitle || page.title, url: path },
  ]) : null;
  const faq = buildFaqJsonLd(getVisibleFaqs(page.faqs));
  const custom = contentCustom(page.custom_schema_json ?? "", "page");
  const disabled = page.schema_type === "Disabled";
  const entries = disabled ? [] : allowedEntries([page.slug ? main : null, breadcrumb, faq]);
  const duplicate = !disabled && schemaWithExtensions(entries, page.seo_options, url, custom.parsed);
  return { main, breadcrumb, faq, custom, disabled, entries, warnings: duplicate ? ["A matching template already supplies this custom schema type."] : [], publicEntries: page.status && page.status !== "published" ? [] : entries };
}

function hasText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isHttpUrl(value: unknown) {
  return hasText(value) && /^https?:\/\//i.test(value) && !!resolveHttpUrl(value);
}

export function validateGeneratedSchema(schema: Record<string, unknown>): string[] {
  if (schema["@context"] !== "https://schema.org") return ["@context must be https://schema.org."];
  const errors: string[] = [];
  if (schema["@type"] === "WebSite" || schema["@type"] === "Organization" || schema["@type"] === "Person") {
    if (!hasText(schema.name)) errors.push("Name is missing.");
    if (!isHttpUrl(schema.url)) errors.push("Website URL must be an absolute HTTP(S) URL.");
    if (schema["@type"] === "Organization" && !isHttpUrl(schema.logo)) errors.push("Logo URL must be an absolute HTTP(S) URL.");
  } else if (["Article", "BlogPosting", "NewsArticle"].includes(String(schema["@type"]))) {
    if (!hasText(schema.headline)) errors.push("Headline is missing.");
    if (!hasText((schema.author as { name?: unknown } | undefined)?.name)) errors.push("Author name is missing.");
    if (!hasText((schema.publisher as { name?: unknown } | undefined)?.name)) errors.push("Publisher name is missing.");
    if (!isHttpUrl((schema.mainEntityOfPage as { "@id"?: unknown } | undefined)?.["@id"])) errors.push("Article URL must be an absolute HTTP(S) URL.");
    if (!hasText(schema.datePublished) || !Number.isFinite(Date.parse(schema.datePublished))) errors.push("Publication date is missing or invalid.");
  } else if (["WebPage", "AboutPage", "ContactPage"].includes(String(schema["@type"]))) {
    if (!hasText(schema.name)) errors.push("Page name is missing.");
    if (!isHttpUrl(schema.url)) errors.push("Page URL must be an absolute HTTP(S) URL.");
  } else if (schema["@type"] === "VideoObject") {
    if (!hasText(schema.name) || !hasText(schema.description)) errors.push("Video name and description are required.");
    if (!Array.isArray(schema.thumbnailUrl) || !schema.thumbnailUrl.length || !schema.thumbnailUrl.every(isHttpUrl)) errors.push("Video thumbnail URL is missing or invalid.");
    if (!hasText(schema.uploadDate) || !Number.isFinite(Date.parse(schema.uploadDate))) errors.push("Video upload date is missing or invalid.");
    if (!isHttpUrl(schema.contentUrl) && !isHttpUrl(schema.embedUrl)) errors.push("A playable video URL is missing.");
  } else if (schema["@type"] === "BreadcrumbList") {
    if (!Array.isArray(schema.itemListElement) || schema.itemListElement.length < 2 ||
        !schema.itemListElement.every((item, index) => item?.["@type"] === "ListItem" &&
          item.position === index + 1 && hasText(item.name) && isHttpUrl(item.item))) {
      errors.push("Expected at least two breadcrumb items with sequential positions, names, and absolute URLs.");
    }
  } else if (schema["@type"] === "FAQPage") {
    if (!Array.isArray(schema.mainEntity) || !schema.mainEntity.length ||
        !schema.mainEntity.every((item) => item?.["@type"] === "Question" && hasText(item.name) &&
          item.acceptedAnswer?.["@type"] === "Answer" && hasText(item.acceptedAnswer.text))) {
      errors.push("Each FAQ needs a question and an accepted answer.");
    }
  } else {
    errors.push("Unsupported generated schema type.");
  }
  return errors;
}

export { analyzeSeo, type SeoCheckItem, type SeoAnalysisResult } from "@/backend/src/seo-analysis";

export function buildFaqJsonLd(faqs: FaqItem[]) {
  if (!faqs || faqs.length === 0) return null;
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((f) => ({
      "@type": "Question",
      name: f.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: f.answer
      }
    }))
  };
}
