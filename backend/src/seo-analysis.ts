import { parseDocument } from "htmlparser2";
import { resolveSeoTemplate } from "./seo-editor-options.js";
import { isSelfCanonical } from "./seo-url-policy.js";
import { descriptiveAlt } from "./seo-alt.js";
import { publishedSeoTitle } from "./seo-title.js";
import { googlebotCrawlAllowed } from "./seo-robots-policy.js";
import { emptyArchive } from "./seo-listing.js";
import { optionalSocialImage, twitterShareImage } from "./seo-social.js";

const siteUrl = new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000");

export type SeoStatus = "pass" | "warn" | "fail" | "partial" | "na" | "info";
export type SeoGroup = "content" | "technical" | "social";
export type SeoCategory = "Basic SEO" | "Additional SEO" | "Title Readability" | "Content Readability";
export interface SeoCheckItem {
  id: string;
  label: string;
  group: SeoGroup;
  status: SeoStatus;
  weight: number;
  detail: string;
  suggestion?: string;
  fraction?: number;
  category?: SeoCategory;
}

export type ContentKind = "post" | "page" | "homepage" | "blog" | "category" | "tag" | "author" | "form";
type SeoProfile = "Article" | "Page" | "Landing page" | "Contact" | "Legal page" | "Homepage" | "Blog archive" | "Category archive" | "Tag archive" | "Author profile" | "Form";
export interface SeoObservation {
  url: string;
  title?: string;
  description?: string;
  robots: string[];
  headers: string | null;
  canonical: string[];
  ogTitle?: string;
  ogDescription?: string;
  ogImage?: string;
  twitterCard?: string;
  twitterTitle?: string;
  twitterDescription?: string;
  twitterImage?: string;
  schema: string[];
}

export interface SeoInput {
  kind: ContentKind;
  title: string;
  slug: string;
  contentHtml?: string;
  metaTitle?: string;
  siteTitle?: string;
  defaultSocialImage?: string;
  metaDescription?: string;
  excerpt?: string;
  focusKeyword?: string;
  secondaryKeywords?: string;
  pillar?: boolean;
  canonicalUrl?: string;
  robotsMeta?: string;
  globalIndexEnabled?: boolean;
  robotsTxt?: string;
  status?: string;
  template?: string;
  featuredImage?: string;
  featuredImageAlt?: string;
  ogTitle?: string;
  ogDescription?: string;
  ogImage?: string;
  twitterCard?: string;
  twitterTitle?: string;
  twitterDescription?: string;
  twitterImage?: string;
  twitterUseFacebook?: boolean;
  postCount?: number;
  customSchemaJson?: string;
  globalSchemaJson?: string;
  schemaPreview?: Record<string, unknown>[];
  schemaGeneration?: { disabled?: boolean; error?: string; warnings?: string[] };
  sitemapListed?: boolean;
  redirectConfigured?: boolean;
  observation?: SeoObservation;
}

export interface SeoAnalysisResult {
  score: number | null;
  unavailable?: string;
  profile: SeoProfile;
  checks: SeoCheckItem[];
  earned: number;
  applicableWeight: number;
  wordCount: number;
  internalLinksCount: number;
  externalLinksCount: number;
  contentQualityScore: number | null;
  secondaryKeywordChecks: { keyword: string; title: boolean; description: boolean; content: boolean; heading: boolean }[];
  socialImages: { platform: "Open Graph" | "Twitter/X"; url: string; card?: string }[];
}

export const seoCategories: readonly SeoCategory[] = ["Basic SEO", "Additional SEO", "Title Readability", "Content Readability"];
const checkCategories: Record<string, SeoCategory> = {
  "meta-desc": "Basic SEO", "focus-topic": "Basic SEO", "focus-url": "Basic SEO",
  "meta-title": "Title Readability", "focus-title": "Title Readability",
  content: "Content Readability", "word-count": "Content Readability", "heading-structure": "Content Readability",
  "media-usage": "Content Readability", "img-alt": "Content Readability", "featured-alt": "Content Readability",
};

function coverageStatus(fraction: number): SeoStatus {
  return fraction === 1 ? "pass" : fraction === 0 ? "fail" : "partial";
}

// The long-form pillar benchmark is documented in SEO-ANALYSIS.md.
function articleLengthCoverage(count: number) {
  if (count > 2500) return 1;
  if (count >= 2000) return 0.7;
  if (count >= 1500) return 0.6;
  if (count >= 1000) return 0.4;
  return count >= 600 ? 0.2 : 0;
}

export const contentWeights = {
  "meta-title": 20,
  "meta-desc": 12,
  content: 20,
  "heading-structure": 12,
  "focus-topic": 8,
  stuffing: 8,
  "img-alt": 8,
  "featured-alt": 4,
  "internal-links": 4,
  "link-quality": 4,
} as const;

export function weightedContentScore(checks: readonly SeoCheckItem[]) {
  let earned = 0;
  let applicableWeight = 0;
  for (const c of checks) {
    if (c.group !== "content" || c.status === "na" || c.status === "info") continue;
    applicableWeight += c.weight;
    earned += c.weight * (c.fraction ?? (c.status === "pass" ? 1 : c.status === "warn" ? 0.5 : 0));
  }
  return { earned, applicableWeight, score: applicableWeight ? Math.round(100 * earned / applicableWeight) : null };
}

const legal = new Set(["privacy", "privacy-policy", "terms", "terms-of-use", "terms-of-service", "terms-and-conditions", "cookie-policy", "disclaimer"]);
function profileFor({ kind, slug, template }: SeoInput): SeoProfile {
  if (kind === "post") return "Article";
  if (kind === "homepage") return "Homepage";
  if (kind === "blog") return "Blog archive";
  if (kind === "category") return "Category archive";
  if (kind === "tag") return "Tag archive";
  if (kind === "author") return "Author profile";
  if (kind === "form") return "Form";
  if (slug === "contact" || slug === "contact-us") return "Contact";
  return legal.has(slug) ? "Legal page" : template === "landing" ? "Landing page" : "Page";
}

export function seoPublicPath(kind: ContentKind, slug: string): string {
  if (kind === "homepage") return "/";
  if (kind === "blog") return "/blog";
  if (!slug || slug === "." || slug === "..") return "";
  const prefix = kind === "post" ? "/blog/" : kind === "category" ? "/category/" : kind === "tag" ? "/tag/" : kind === "author" ? "/author/" : kind === "form" ? "/forms/" : "/";
  return prefix + encodeURIComponent(slug);
}

export type SeoRedirect = { old_path: string; is_active: boolean };
export function hasActiveSeoRedirect(redirects: readonly SeoRedirect[] | undefined, path: string): boolean {
  if (!path) return false;
  const normalizePath = (value: string) => {
    try { return decodeURI(value).replace(/\/$/, "") || "/"; }
    catch { return value.replace(/\/$/, "") || "/"; }
  };
  const normalized = normalizePath(path);
  return redirects?.some(redirect => redirect.is_active && normalizePath(redirect.old_path) === normalized) ?? false;
}

function webUrl(value: string, base: URL, relative: boolean): URL | undefined {
  if (!value || /[\u0000-\u0020\u007f\\]/.test(value) || /%(?![0-9a-f]{2})/i.test(value)) return;
  if (!relative && !value.startsWith("/") && !/^https?:\/\//i.test(value)) return;
  if (/^https?:/i.test(value) && !/^https?:\/\/[^/]/i.test(value)) return;
  try {
    const url = new URL(value, base);
    if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password) return url;
  } catch { /* invalid URL */ }
}

type HtmlNode = ReturnType<typeof parseDocument>["children"][number];
function visit(root: HtmlNode[], fn: (n: HtmlNode) => boolean | void) {
  const stack = [...root].reverse();
  while (stack.length) {
    const node = stack.pop()!;
    if (fn(node) !== false && "children" in node) {
      for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
    }
  }
}
const normalize = (s: string) => s.normalize("NFC").replace(/\s+/gu, " ").trim();
const wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });
const wordsIn = (s: string) => {
  let count = 0;
  for (const segment of wordSegmenter.segment(s)) if (segment.isWordLike) count++;
  return count;
};
const charCount = (s: string) => Array.from(s).length;
const tagName = (n: HtmlNode) => "name" in n ? n.name : "";
const hidden = (n: HtmlNode) => "attribs" in n && ("hidden" in n.attribs || ["script", "style", "template"].includes(n.name));
function textOf(nodes: HtmlNode[]) {
  let text = "";
  visit(nodes, n => {
    if (hidden(n)) return false;
    if (n.type === "text") text += n.data;
    else if (/^(p|div|section|li|h[1-6]|br|tr|blockquote)$/i.test(tagName(n))) text += " ";
  });
  return normalize(text);
}

export function exactPhraseCount(text: string, phrase: string): number {
  const query = normalize(phrase);
  if (!query) return 0;
  const escaped = query.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
  return [...normalize(text).matchAll(new RegExp("(?<![\\p{L}\\p{N}\\p{M}_])" + escaped + "(?![\\p{L}\\p{N}\\p{M}_])", "giu"))].length;
}

function indexDirectives(values: string[], header = false) {
  return values.flatMap(value => {
    let bot = "";
    return value.split(",").flatMap(piece => {
      const prefix = /^\s*([\w-]+)\s*:\s*(.*)$/.exec(piece);
      if (header && prefix && !["max-snippet","max-image-preview","max-video-preview","unavailable_after"].includes(prefix[1]!.toLowerCase())) {
        bot = prefix[1]!.toLowerCase();
        piece = prefix[2]!;
      }
      return !bot || bot === "googlebot" ? piece.trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
    });
  });
}
const blocksIndex = (directives: string[]) => directives.some(x => x === "noindex" || x === "none");

export function readPublishedSeo(html: string, url: string, header: string | null): SeoObservation {
  const o: SeoObservation = { url, title: "", description: "", robots: [], headers: header, canonical: [], schema: [] };
  visit(parseDocument(html).children, n => {
    if (!("attribs" in n)) return;
    const a = n.attribs;
    if (n.name === "template") return false;
    if (n.name === "title" && !o.title) o.title = textOf(n.children);
    if (n.name === "link" && a.rel?.toLowerCase().split(/\s+/).includes("canonical")) o.canonical.push(a.href ?? "");
    if (n.name === "meta") {
      const key = (a.property || a.name || "").toLowerCase();
      const val = a.content ?? "";
      if (key === "robots" || key === "googlebot") o.robots.push(val);
      if (key === "description" && !o.description) o.description = val;
      if (key === "og:title") o.ogTitle ??= val;
      if (key === "og:description") o.ogDescription ??= val;
      if (key === "og:image") o.ogImage ??= val;
      if (key === "twitter:card") o.twitterCard ??= val;
      if (key === "twitter:title") o.twitterTitle ??= val;
      if (key === "twitter:description") o.twitterDescription ??= val;
      if (key === "twitter:image") o.twitterImage ??= val;
    }
    if (n.name === "script" && a.type?.toLowerCase() === "application/ld+json") {
      o.schema.push(n.children.map(c => c.type === "text" ? c.data : "").join(""));
    }
  });
  return o;
}

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const hasText = (x: unknown) => typeof x === "string" && !!x.trim();
const schemaContext = (x: unknown): boolean => {
  if (Array.isArray(x)) return x.some(schemaContext);
  const uri = isRecord(x) ? x["@vocab"] : x;
  return typeof uri === "string" && /^https?:\/\/schema\.org\/?$/i.test(uri);
};
function schemaIssues(values: unknown[], base: URL) {
  const types = new Set<string>();
  const errors: string[] = [];
  const notes: string[] = [];
  const recognized = new Set(["Article", "BlogPosting", "NewsArticle", "BreadcrumbList", "Organization", "WebSite", "WebPage", "FAQPage", "VideoObject", "ImageObject", "ContactPage", "AboutPage", "Person"]);
  const urlValue = (x: unknown): boolean => typeof x === "string" ? !!webUrl(x, base, false) : isRecord(x) && typeof x["@id"] === "string" && !!webUrl(x["@id"], base, false);
  function node(value: unknown, context = false, depth = 0) {
    if (depth > 16) { errors.push("Schema nesting exceeds the audit limit."); return; }
    if (Array.isArray(value)) {
      if (!value.length) errors.push("Empty JSON-LD array.");
      value.forEach(item => node(item, context, depth + 1)); return;
    }
    if (!isRecord(value)) { errors.push("JSON-LD must contain schema objects."); return; }
    const validContext = value["@context"] == null ? context : schemaContext(value["@context"]);
    if (value["@graph"] !== undefined) { node(value["@graph"], validContext, depth + 1); if (!value["@type"]) return; }
    const rawTypes = Array.isArray(value["@type"]) ? value["@type"] : [value["@type"]];
    if (!validContext || !rawTypes.every(hasText) || !rawTypes.length) {
      errors.push("A schema.org context and one or more @type values are required."); return;
    }
    for (const type of rawTypes) {
      const name = String(type).replace(/^https?:\/\/schema\.org\//i, "");
      types.add(name);
      if (!recognized.has(name)) { notes.push(name + ": type-specific rules are not checked here."); continue; }
      if (["Article", "BlogPosting", "NewsArticle"].includes(name)) {
        if (!hasText(value.headline)) notes.push(name + ": add a headline.");
        if (!value.author) notes.push(name + ": add an author.");
        if (!value.image) notes.push(name + ": add a representative image.");
        for (const key of ["datePublished", "dateModified"]) {
          if (value[key] != null && (typeof value[key] !== "string" || !Number.isFinite(Date.parse(value[key])))) errors.push(name + ": invalid " + key + ".");
        }
        if (!value.datePublished) notes.push(name + ": add a publication date when known.");
      } else if (name === "BreadcrumbList") {
        const items = value.itemListElement;
        if (!Array.isArray(items) || items.length < 2 || items.some((item, i) => !isRecord(item) || item["@type"] !== "ListItem" || Number(item.position) !== i + 1 || !(hasText(item.name) || isRecord(item.item) && hasText(item.item.name)) || (i < items.length - 1 || item.item != null) && !urlValue(item.item))) errors.push("BreadcrumbList needs at least two named, ordered ListItems with valid URLs; the last URL is optional.");
      } else if (name === "Organization" || name === "WebSite") {
        if (!hasText(value.name) || !urlValue(value.url)) notes.push(name + ": check its name and URL.");
        if (name === "Organization" && value.logo != null && !urlValue(value.logo) && !(isRecord(value.logo) && urlValue(value.logo.url ?? value.logo.contentUrl))) errors.push("Organization: invalid logo URL.");
      } else if (name === "FAQPage" && (!Array.isArray(value.mainEntity) || !value.mainEntity.length || value.mainEntity.some(q => !isRecord(q) || !hasText(q.name) || !isRecord(q.acceptedAnswer) || !hasText(q.acceptedAnswer.text)))) {
        errors.push("FAQPage needs questions and answers.");
      } else if (name === "VideoObject" && (!hasText(value.name) || !value.thumbnailUrl || typeof value.uploadDate !== "string" || !Number.isFinite(Date.parse(value.uploadDate)))) {
        notes.push("VideoObject: check the name, thumbnail and upload date.");
      } else if (name === "Person" && !hasText(value.name)) {
        notes.push("Person: add a name.");
      } else if (name === "ImageObject" && !urlValue(value.contentUrl ?? value.url)) {
        notes.push("ImageObject: add a valid image URL.");
      }
    }
  }
  for (const v of values) {
    if (typeof v !== "string") { node(v); continue; }
    if (!v.trim()) continue;
    try { node(JSON.parse(v)); } catch { errors.push("Invalid JSON-LD syntax."); }
  }
  return { types: [...types], errors: [...new Set(errors)], notes: [...new Set(notes)] };
}

export function analyzeSeo(input: SeoInput): SeoAnalysisResult {
  const profile = profileFor(input);
  const path = seoPublicPath(input.kind, input.slug);
  const observed = input.observation;
  const base = new URL(observed?.url || path || "/", siteUrl);
  const checks: SeoCheckItem[] = [];
  const metadataOnly = profile !== "Article" && profile !== "Page" && profile !== "Landing page";
  function add(group: SeoGroup, id: string, label: string, status: SeoStatus, detail: string, suggestion?: string, fraction?: number) {
    checks.push({ id, label, group, status, detail, suggestion, fraction,
      category: group === "content" ? checkCategories[id] ?? "Additional SEO" : undefined,
      weight: group === "content" && Object.hasOwn(contentWeights, id) ? contentWeights[id as keyof typeof contentWeights] : 0 });
  }
  function content(id: string, label: string, status: SeoStatus, detail: string, suggestion?: string, fraction?: number) {
    if (metadataOnly && id !== "meta-title" && id !== "meta-desc") return;
    add("content", id, label, status, detail, suggestion, fraction);
  }
  const tech = (...args: [string, string, SeoStatus, string, string?]) => add("technical", ...args);
  const social = (...args: [string, string, SeoStatus, string, string?]) => add("social", ...args);
  const html = parseDocument(input.contentHtml ?? "").children;
  const text = textOf(html);
  const wordCount = wordsIn(text);
  const fixedPage = input.kind === "page" ? input.slug === "contact" ? {
    title: "Contact", description: "Get in touch with the ContentFlow editorial team."
  } : input.slug === "about" ? {
    title: "About", description: "About ContentFlow - our editorial team, mission, and publishing standards."
  } : undefined : undefined;
  const rawMetaTitle = resolveSeoTemplate(input.metaTitle, input) || fixedPage?.title || input.title.trim();
  const metaTitle = observed?.title !== undefined ? observed.title.trim() : input.siteTitle === undefined ? rawMetaTitle : publishedSeoTitle(rawMetaTitle, input.siteTitle);
  const description = observed?.description !== undefined ? observed.description.trim() : resolveSeoTemplate(input.metaDescription, input) || fixedPage?.description || (input.kind === "post" ? input.excerpt?.trim() : "") || "";
  content("meta-title", "Search title", !metaTitle ? "fail" : charCount(metaTitle) > 60 ? "warn" : "pass",
    metaTitle ? charCount(metaTitle) + " characters." : "No SEO title or content title.", "Use a concise, descriptive title that reflects the page.");
  content("meta-desc", "Meta description", !description || charCount(description) > 160 ? "warn" : "pass",
    description ? charCount(description) + " characters." : "No description or post excerpt is available.", "Summarize what the visitor will find on this page.");
  const editable = input.kind === "post" || input.kind === "page";
  const templateBody = !editable || !!fixedPage && !text;
  content("content", "Readable main content", templateBody ? "na" : text ? "pass" : "warn",
    templateBody ? "This body is supplied by the public template, beyond the saved editor content." : text ? "The saved body includes readable text." : "No readable text in the editor body.", "Add useful explanatory text where it fits the purpose of the page.");
  const lengthCoverage = input.pillar && !templateBody && !metadataOnly ? articleLengthCoverage(wordCount) : undefined;
  content("word-count", "Content length", templateBody ? "na" : lengthCoverage === undefined ? "info" : coverageStatus(lengthCoverage),
    templateBody ? "Template-supplied text is outside this check." : `${wordCount} words. ${lengthCoverage === undefined ? "There is no required minimum." : "Measured against the long-form pillar benchmark."}`,
    "Cover the topic with the detail readers need.", lengthCoverage);

  const headings: { level: number; label: string }[] = [];
  let intro = ""; let paragraphCount = 0;
  const media = new Set<string>();
  let missingAlt = 0, emptyAlt = 0, altPresent = 0, inappropriateEmptyAlt = 0, genericAlt = 0;
  let badLinks = 0, functionalLinks = 0, nofollowLinks = 0;
  let internalLinksCount = 0, externalLinksCount = 0;
  visit(html, n => {
    if (hidden(n)) return false;
    if (!("attribs" in n)) return;
    const { name, attribs: a, children } = n;
    if (/^h[1-6]$/.test(name)) headings.push({ level: Number(name[1]), label: textOf(children) });
    if (name === "p") { const p = textOf(children); if (p) { paragraphCount++; intro ||= p; } }
    if (["img", "video", "iframe"].includes(name)) {
      const src = a.src || (name === "video" ? children.find(child => tagName(child) === "source" && "attribs" in child && child.attribs.src) : undefined);
      const value = typeof src === "string" ? src : src && "attribs" in src ? src.attribs.src : undefined;
      const address = value ? webUrl(value, base, true) : undefined;
      if (address && (name !== "iframe" || /^(?:www\.)?(?:youtube(?:-nocookie)?\.com|player\.vimeo\.com)$/i.test(address.hostname))) media.add(address.href);
    }
    if (name === "img") {
      if (!Object.hasOwn(a, "alt")) missingAlt++;
      else if (a.alt?.trim()) { altPresent++; if (!descriptiveAlt(a.alt)) genericAlt++; }
      else {
        emptyAlt++;
        let parent = n.parent;
        while (parent && "name" in parent && parent.name !== "a") parent = parent.parent;
        if (parent && "name" in parent && parent.name === "a" && !parent.attribs["aria-label"]?.trim() && !parent.attribs["aria-labelledby"]?.trim() && !textOf(parent.children)) inappropriateEmptyAlt++;
      }
    }
    if (name === "a") {
      const href = a.href?.trim() || "";
      if (!href || href === "#" || /^javascript:|^data:/i.test(href)) { badLinks++; return; }
      if (/^(?:mailto:|tel:|sms:).+/i.test(href) || href.startsWith("#")) { functionalLinks++; return; }
      const dest = webUrl(href, base, true);
      if (!dest || dest.origin === base.origin && /^\/(?:api|admin)(?:\/|$)/.test(dest.pathname)) { badLinks++; return; }
      if (a.rel?.toLowerCase().split(/\s+/).includes("nofollow")) nofollowLinks++;
      if (dest.origin !== base.origin && dest.origin !== siteUrl.origin) externalLinksCount++;
      else if (dest.pathname !== base.pathname || dest.search !== base.search) internalLinksCount++;
    }
  });

  const generatedHeading = input.kind === "post" || input.kind === "page" && (!!fixedPage || input.template !== "landing");
  const levels = [...(generatedHeading ? [1] : []), ...headings.map(h => h.level)];
  const headingIssues: string[] = [];
  if (!levels.includes(1)) headingIssues.push("no main H1");
  if (levels.filter(n => n === 1).length > 1) headingIssues.push("multiple H1s (includes any template H1)");
  if (levels.some((n,i) => n > (levels[i - 1] ?? 0) + 1)) headingIssues.push("a heading level was skipped");
  if (!levels.includes(2) && (headings.some(h => h.level >= 3) || paragraphCount >= 4)) headingIssues.push("no H2");
  if (headings.some(h => !h.label)) headingIssues.push("an empty heading");
  content("heading-structure", "Heading hierarchy (H1–H6)", !editable ? "na" : headingIssues.length ? "warn" : "pass",
    !editable ? "Dynamic homepage headings are outside this editor check." : headingIssues.length ? headingIssues.join("; ") + "." : "Heading levels follow a logical order.", "Keep a clear main heading and nest sections in order. Add H2s where useful; multiple H1s are not a Google penalty by themselves.");

  const phrase = input.focusKeyword?.trim() ?? "";
  const occurrences = exactPhraseCount(text, phrase);
  const placement = [metaTitle, input.title, intro || text.slice(0,400), ...headings.map(h=>h.label)].some(x => exactPhraseCount(x, phrase) > 0);
  const repeatedTitle = exactPhraseCount(metaTitle, phrase) > 1;
  const repeatedBlocks = exactPhraseCount(text, phrase) >= 3 && new Set(text.toLowerCase().split(/\s+/)).size <= 3 && wordCount >= 6;
  const concentration = wordCount ? occurrences / wordCount * 100 : 0;
  const stuffing = repeatedTitle || repeatedBlocks || (occurrences >= 5 && concentration >= 7);
  content("focus-topic", "Focus phrase placement", !editable || !phrase ? "na" : placement ? "pass" : "warn",
    !phrase ? "No focus phrase selected; this check does not affect the score." : placement ? "Exact phrase found in a prominent location." : "Exact phrase not found in the title, introduction, or a heading.", "Use the selected phrase naturally if it fits; do not force it.");
  content("stuffing", "Repetitive phrase use", !editable || !phrase ? "na" : stuffing ? "warn" : "pass",
    !phrase ? "No focus phrase to test." : stuffing ? "Possible unnatural repetition detected by a CMS heuristic." : "No obvious repetition detected for the focus phrase.", "Read the copy aloud. Remove repetitive phrases that add no information.");
  content("density", "Focus phrase frequency", !editable || !phrase ? "na" : "info", occurrences + " exact match(es); " + concentration.toFixed(2) + " occurrences per 100 words. No target density.", "Prioritize readable, useful language.");
  if (phrase && !metadataOnly) {
    const inTitle = exactPhraseCount(metaTitle, phrase) > 0;
    const inSlug = exactPhraseCount(input.slug.replace(/-/g, " "), phrase) > 0;
    content("focus-title", "Primary phrase in search title", inTitle ? "pass" : "warn", inTitle ? "The phrase appears in the search title." : "No exact match in the search title.", "Use the phrase when it describes the page naturally.");
    content("focus-url", "Primary phrase in permalink", !path ? "na" : inSlug ? "pass" : "info", inSlug ? "The phrase appears in the slug." : "The slug does not contain the exact phrase.", "Keep the URL descriptive. Avoid changing published URLs just to add a phrase.");
  }
  const densityCoverage = lengthCoverage !== undefined && wordCount >= 600 && phrase
    ? Math.min(1, concentration / 1, concentration > 1.5 ? 1.5 / concentration : 1) : undefined;
  if (densityCoverage !== undefined) {
    content("pillar-density", "Primary keyword density", concentration > 2.5 ? "warn" : coverageStatus(densityCoverage),
      `${concentration.toFixed(2)} exact occurrences per 100 words. Pillar benchmark only.`, "Prefer natural phrasing. Review repetition and cover relevant concepts.", densityCoverage);
  }
  const mediaCoverage = lengthCoverage === undefined ? undefined : Math.min(media.size / 4, 1);
  if (mediaCoverage !== undefined) {
    content("media-usage", "Media usage", coverageStatus(mediaCoverage),
      `${media.size} distinct inline image(s) or video(s). The pillar benchmark awards full coverage at four.`, "Add visuals where they clarify the page.", mediaCoverage);
  }

  const imageCount = missingAlt + emptyAlt + altPresent;
  content("img-alt", "Inline image alt text", !imageCount ? "na" : missingAlt || inappropriateEmptyAlt ? "fail" : genericAlt ? "warn" : "pass",
    imageCount ? missingAlt + " missing; " + emptyAlt + " empty; " + inappropriateEmptyAlt + " empty on image-only links without accessible text." + (genericAlt ? " " + genericAlt + " generic or filename-only alts." : "") : "No inline images.", "Describe informative images. Use alt=\"\" only for decoration; give image links an accessible name.",
    imageCount ? (imageCount - missingAlt - inappropriateEmptyAlt - genericAlt / 2) / imageCount : undefined);
  const coverAlt = input.featuredImageAlt?.trim();
  content("featured-alt", "Featured image alt text", !input.featuredImage ? "na" : descriptiveAlt(coverAlt) ? "pass" : "warn",
    !input.featuredImage ? "No featured image." : descriptiveAlt(coverAlt) ? "Descriptive media alt text is supplied." : coverAlt ? "The media alt appears generic or filename-only." : "No descriptive media alt is saved; the template title fallback is not a verified image description.", "Describe the featured image in the Media Library. Decorative inline images can use empty alt text.");
  content("internal-links", "Internal links", !editable || !text ? "na" : internalLinksCount ? "pass" : input.kind === "post" ? "warn" : "info",
    internalLinksCount + " link(s) to other site URLs.", "Link to relevant internal pages where it helps the visitor.");
  content("external-links", "External links", !editable ? "na" : "info", externalLinksCount + " external link(s). External links are not required.", "Cite trustworthy external sources when they support your content.");
  content("link-quality", "Link markup and destinations", !badLinks && !functionalLinks && !nofollowLinks && !internalLinksCount && !externalLinksCount ? "na" : badLinks ? "warn" : "pass",
    badLinks + " empty, invalid, script-only or private-route link(s); " + functionalLinks + " functional anchors/actions; " + nofollowLinks + " nofollow link(s). Checks syntax, not HTTP reachability.", "Use ordinary <a href> links for pages you expect search engines to discover.");

  const autoCanonical = path || "";
  const configured = input.canonicalUrl?.trim();
  const selected = observed ? observed.canonical[0] ?? "" : configured || autoCanonical;
  const canonical = webUrl(selected, base, false);
  const invalidCanonical = !canonical || !!canonical.hash;
  const same = !!canonical && isSelfCanonical(canonical.href, base, siteUrl);
  tech("canonical", "Canonical URL", !path && !observed ? "na" : invalidCanonical ? "fail" : (observed?.canonical.length ?? 0) > 1 || !same ? "warn" : "pass",
    invalidCanonical ? "Missing or invalid HTTP(S) canonical; fragments are not supported." : (observed?.canonical.length ?? 0) > 1 ? "Multiple canonical declarations observed." : (observed ? "Published: " : configured ? "Custom: " : "Automatic: ") + canonical.href + (same ? "" : " (different URL)."),
    "Use one preferred canonical URL. A different target is appropriate only when intentionally consolidating duplicates.");

  const configuredRobots = indexDirectives([input.robotsMeta ?? ""]);
  const globalBlocked = input.globalIndexEnabled === false;
  const archiveEmpty = emptyArchive(input.kind,input.postCount);
  const crawlBlocked = !globalBlocked && !!path && !googlebotCrawlAllowed(input.robotsTxt, base.pathname + base.search);
  const robots = observed ? indexDirectives(observed.robots) : globalBlocked || archiveEmpty ? [...configuredRobots.filter(x => x !== "index"), "noindex"] : configuredRobots;
  const http = indexDirectives(observed?.headers ? [observed.headers] : [], true);
  const htmlBlocked = blocksIndex(robots), headerBlocked = blocksIndex(http);
  const missingGlobalDirective = globalBlocked && !!observed && !htmlBlocked && !headerBlocked;
  const published = input.kind === "homepage" || input.kind === "blog" || input.status === "published";
  tech("robots-meta", "Robots meta / Googlebot", htmlBlocked ? "fail" : robots.includes("nofollow") ? "warn" : "pass",
    (observed ? "Observed: " : "Configured: ") + (robots.join(", ") || "no restrictive index directive") + (!observed && robots.includes("none") ? " (verify this legacy directive in the rendered HTML)." : "."), "Remove noindex only if you want this URL searchable. Review nofollow when links should be discovered.");
  tech("robots-header", "X-Robots-Tag", !observed ? "na" : headerBlocked ? "fail" : http.includes("nofollow") ? "warn" : "pass",
    !observed ? "HTTP response has not been checked." : observed.headers === null ? "No X-Robots-Tag header in this response." : "Observed: " + observed.headers, "Inspect the public response; review hosting rules if a header conflicts with intended indexing.");
  tech("robots-txt", "Robots.txt / Googlebot crawl", input.robotsTxt === undefined ? "na" : crawlBlocked ? "fail" : "pass",
    input.robotsTxt === undefined ? "Saved robots.txt was not supplied to this check." : crawlBlocked ? "Saved robots.txt blocks Googlebot from crawling this URL (not a noindex directive)." : "Effective robots.txt permits Googlebot to crawl this URL.", "Review crawler access in Robots.txt Management.");
  tech("indexability", "Indexability signals", globalBlocked || archiveEmpty || htmlBlocked || headerBlocked ? "fail" : crawlBlocked ? "warn" : !published || !observed ? "info" : "pass",
    missingGlobalDirective ? "Global indexing is disabled but the checked public response does not contain noindex." : globalBlocked ? "Site-wide indexing is disabled." : archiveEmpty ? observed && !htmlBlocked && !headerBlocked ? "Empty archive should be noindex, but the checked response did not contain noindex." : "Empty archive is automatically noindex until it contains a published article." : crawlBlocked ? "Googlebot is blocked by robots.txt; this is not proof of de-indexing." : htmlBlocked || headerBlocked ? "A checked robots directive blocks indexing." : !published ? "Not published; public indexability is not applicable." : observed ? "No noindex signal in the checked HTML or HTTP header. Google indexing is not confirmed." : "No configured noindex signal. Public HTML and headers not yet checked.", "Use Search Console URL Inspection for Google’s crawl, selected canonical and indexing status.");
  tech("redirect", "Content redirect", input.redirectConfigured ? "warn" : "info", input.redirectConfigured ? "This URL has a configured redirect or removal response." : "No content-level redirect is configured.", "Evaluate the preferred destination instead of the redirected URL.");
  const eligible = input.kind !== "form" && published && !input.redirectConfigured && !globalBlocked && !archiveEmpty && !crawlBlocked && !htmlBlocked && !headerBlocked && !invalidCanonical && same && (observed?.canonical.length ?? 0) <= 1;
  const mismatch = input.sitemapListed !== undefined && input.sitemapListed !== eligible;
  tech("sitemap", "XML sitemap eligibility", mismatch ? "warn" : eligible ? "pass" : "na",
    (eligible ? "Eligible: published, self-canonical, crawlable and no checked noindex signal." : input.kind === "form" ? "Standalone utility forms are not automatically listed in the sitemap." : "Not eligible under the CMS audit rules.") + (input.sitemapListed === undefined ? " Actual membership has not been checked." : input.sitemapListed ? " Listed in the CMS sitemap feed." : " Not listed in the CMS sitemap feed."), "Include only preferred, indexable URLs. The audit does not rewrite the sitemap.");

  const configuredSchema = [input.globalSchemaJson, input.customSchemaJson].filter((x): x is string => !!x?.trim());
  const schema = schemaIssues(observed ? observed.schema : [...input.schemaPreview ?? [], ...configuredSchema], base);
  const generation = input.schemaGeneration;
  const missingArticle = !!observed && input.kind === "post" && !generation?.disabled && !schema.types.some(t => ["Article", "BlogPosting", "NewsArticle"].includes(t));
  const missingProfile = !!observed && input.kind === "author" && !schema.types.includes("ProfilePage");
  const missingPage = !!observed && input.kind === "page" && !generation?.disabled && !schema.types.some(t => ["WebPage", "AboutPage", "ContactPage"].includes(t));
  const absentSchema = !schema.types.length && !schema.errors.length;
  tech("schema", "Structured data / JSON-LD", schema.errors.length || generation?.error ? "fail" : missingArticle || missingPage || missingProfile || schema.notes.length || generation?.warnings?.length ? "warn" : absentSchema ? "na" : "pass",
    [observed ? "Published markup checked." : "Saved/configured preview only.",
      ...(generation?.disabled ? ["Content-specific generation is disabled. Shared website markup is separate."] : []),
      ...(generation?.error ? ["Saved custom markup blocked: " + generation.error] : []), ...(generation?.warnings ?? []),
      schema.types.length ? "Types: " + schema.types.join(", ") + "." : "No checked schema types.", ...schema.errors, ...schema.notes,
      ...(missingArticle ? ["No Article, BlogPosting or NewsArticle markup found on the published post."] : []),
      ...(missingPage ? ["No WebPage, AboutPage or ContactPage entity found in the published page."] : []),
      ...(missingProfile ? ["No ProfilePage markup found on the author profile."] : [])].join(" "), "Validate rendered JSON-LD with Google's Rich Results Test or the Schema Markup Validator. Markup does not guarantee a result feature.");

  const ogTitle = observed ? observed.ogTitle : input.ogTitle || rawMetaTitle;
  const ogDescription = observed ? observed.ogDescription : input.ogDescription || description;
  const ogImage = observed ? observed.ogImage : optionalSocialImage(input.ogImage) || optionalSocialImage(input.featuredImage) || optionalSocialImage(input.defaultSocialImage);
  for (const [id, label, value] of [["og-title","Open Graph title",ogTitle], ["og-description","Open Graph description",ogDescription]] as const) {
    social(id, label, value?.trim() ? "pass" : "warn", value?.trim() ? (observed ? "Detected in published HTML." : "The configured value or a template fallback is available.") : "Missing.", "Set an accurate, shareable " + label.split(" ").at(-1) + ".");
  }
  social("og-image", "Open Graph image", ogImage ? webUrl(ogImage.trim(), base, false) ? "pass" : "fail" : "warn",
    !ogImage ? "No sharing image found." : webUrl(ogImage.trim(), base, false) ? "Image URL syntax is valid; dimensions and fetchability are not verified." : "Invalid sharing image URL.", "Set a representative image that social crawlers can fetch.");
  const sameSocial = input.twitterUseFacebook !== false;
  const twitterTitle = observed ? observed.twitterTitle : (sameSocial ? input.ogTitle : input.twitterTitle) || rawMetaTitle;
  const twitterDescription = observed ? observed.twitterDescription : (sameSocial ? input.ogDescription : input.twitterDescription) || description;
  const twitterImage = observed ? observed.twitterImage || optionalSocialImage(observed.ogImage) : twitterShareImage({ useFacebook: sameSocial, twitterImage: input.twitterImage, featuredImage: input.featuredImage, ogImage });
  const twitterFallback = !!observed && !observed.twitterImage && !!optionalSocialImage(observed.ogImage);
  const card = observed ? observed.twitterCard : input.twitterCard || (input.kind === "post" || twitterImage ? "summary_large_image" : "summary");
  social("twitter-title", "Twitter/X title", twitterTitle?.trim() ? "pass" : "warn", twitterTitle?.trim() ? "A share title is available." : "No Twitter/X title found.", "Use an accurate share title.");
  social("twitter-description", "Twitter/X description", twitterDescription?.trim() ? "pass" : "warn", twitterDescription?.trim() ? "A share description is available." : "No Twitter/X description found.", "Use a concise, relevant description.");
  social("twitter-image", "Twitter/X image", twitterImage ? webUrl(twitterImage, base, false) ? "pass" : "fail" : "na", twitterImage ? (twitterFallback ? "Open Graph supplies the fallback image; URL syntax checked." : "Image URL syntax checked; fetchability is not verified.") : "No Twitter/X or fallback sharing image found.", "Use a representative image where appropriate.");
  social("twitter-card", "Twitter/X Card", card ? ["summary","summary_large_image","app","player"].includes(card) ? card === "summary_large_image" && !twitterImage ? "warn" : "pass" : "fail" : "warn",
    card ? "Card: " + card + (card === "summary_large_image" && !twitterImage ? " (no sharing image found)." : ".") : "No explicit twitter:card; platforms may fall back to Open Graph.", "Check the shared preview and supply a suitable image for a large-image card.");

  for (const [id, label, limit] of [["lcp","LCP","2.5 s"],["inp","INP","200 ms"],["cls","CLS","0.10"]]) {
    tech(id!, label!, "na", "No retained field data. Good: at or below " + limit + " at the 75th percentile.", "Review measured field data in PageSpeed Insights or Search Console; no score is estimated here.");
  }
  if (["category", "tag", "author"].includes(input.kind) && input.postCount !== undefined) {
    add("technical", "archive-content", "Published archive content", input.postCount === 0 ? "warn" : "info",
      `${input.postCount} published article(s).`, "Keep archive pages useful and avoid indexing empty or duplicate archives without a reason.");
  }
  const result = weightedContentScore(checks);
  const unavailable = globalBlocked ? "Site-wide search indexing is disabled." : archiveEmpty ? "Empty archive: automatically excluded until a post is published." : crawlBlocked ? "Googlebot crawling is blocked by robots.txt." : blocksIndex(configuredRobots) || htmlBlocked || headerBlocked
    ? "Search indexing is disabled (noindex)."
    : input.redirectConfigured ? "This URL redirects or is intentionally unavailable." : ["trash", "archived", "private"].includes(input.status ?? "") ? "This content is excluded from public search."
    : !invalidCanonical && !same ? "A different canonical URL is preferred."
    : result.score === null ? "No applicable content checks." : undefined;
  return {
    ...result, profile, checks, wordCount, internalLinksCount, externalLinksCount,
    socialImages: [
      ...(ogImage ? [{ platform: "Open Graph" as const, url: ogImage }] : []),
      ...(twitterImage ? [{ platform: "Twitter/X" as const, url: twitterImage, card }] : []),
    ],
    contentQualityScore: lengthCoverage === undefined || mediaCoverage === undefined
      ? null : Math.round(100 * Math.min(lengthCoverage, mediaCoverage, densityCoverage ?? 1)),
    secondaryKeywordChecks: readSecondaryKeywords(input.secondaryKeywords, phrase).map(keyword => ({
      keyword, title: exactPhraseCount(metaTitle, keyword) > 0, description: exactPhraseCount(description, keyword) > 0,
      content: exactPhraseCount(text, keyword) > 0, heading: headings.some(h => exactPhraseCount(h.label, keyword) > 0),
    })),
    ...(unavailable ? { score: null, earned: 0, applicableWeight: 0, unavailable } : {})
  };
}

export function readSecondaryKeywords(value = "", primary = "") {
  const seen = new Set([normalize(primary).toLowerCase()]);
  return value.split(",").map(normalize).filter(keyword => {
    const key = keyword.toLowerCase();
    if (!keyword || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

type SavedSeoFields = {
  title: string; slug: string; content_html?: string | null; meta_title?: string | null;
  meta_description?: string | null; excerpt?: string | null; focus_keyword?: string | null;
  canonical_url?: string | null; robots_meta?: string | null; status?: string; template?: string;
  featured_image?: string | null; featured_image_alt?: string | null; og_title?: string | null;
  og_description?: string | null; og_image?: string | null; twitter_card?: string | null;
  custom_schema_json?: string | null;
  secondary_keywords?: string | null;
  seo_options?: { pillar?: boolean; canonicalUrl?: string; twitterCard?: string | null; twitterTitle?: string; twitterDescription?: string; twitterImage?: string; twitterUseFacebook?: boolean; redirect?: { status: number } | null } | null;
};

export function analyzeSavedSeo(row: SavedSeoFields, kind: ContentKind, extras: Partial<Pick<SeoInput, "sitemapListed" | "observation" | "globalSchemaJson" | "schemaPreview" | "schemaGeneration" | "postCount" | "globalIndexEnabled" | "siteTitle" | "defaultSocialImage" | "robotsTxt" | "redirectConfigured">> = {}): SeoAnalysisResult {
  return analyzeSeo({
    kind, title: row.title, slug: row.slug, contentHtml: row.content_html ?? undefined,
    metaTitle: row.meta_title ?? undefined, metaDescription: row.meta_description ?? undefined,
    excerpt: row.excerpt ?? undefined, focusKeyword: row.focus_keyword ?? undefined,
    secondaryKeywords: row.secondary_keywords ?? undefined, pillar: row.seo_options?.pillar,
    canonicalUrl: row.canonical_url || row.seo_options?.canonicalUrl, robotsMeta: row.robots_meta ?? undefined,
    status: row.status, template: row.template, featuredImage: row.featured_image ?? undefined,
    featuredImageAlt: row.featured_image_alt ?? undefined, ogTitle: row.og_title ?? undefined,
    ogDescription: row.og_description ?? undefined, ogImage: row.og_image ?? undefined,
    twitterCard: row.twitter_card ?? row.seo_options?.twitterCard ?? undefined,
    twitterTitle: row.seo_options?.twitterTitle, twitterDescription: row.seo_options?.twitterDescription,
    twitterImage: row.seo_options?.twitterImage, twitterUseFacebook: row.seo_options?.twitterUseFacebook,
    customSchemaJson: row.custom_schema_json ?? undefined, redirectConfigured: !!row.seo_options?.redirect, ...extras,
  });
}
