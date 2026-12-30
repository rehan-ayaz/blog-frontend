import { parseFragment, type DefaultTreeAdapterMap } from "parse5";

export const indexPageSize = 50;
export const textPageSize = 12;
export const maxPage = 1_000_000;
const articleByteLimit = 20_000;
const rawHtmlLimit = 256_000;
const exclude = new Set(["script", "style", "template", "iframe", "svg", "noscript", "object"]);
const breaks = new Set(["address", "article", "aside", "blockquote", "br", "dd", "div", "dl", "dt", "figure", "figcaption", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "li", "main", "ol", "p", "pre", "section", "table", "thead", "tbody", "tr", "ul"]);

export type LlmPostSummary = { slug: string; title: string; excerpt: string; category_name?: string | null; author_name?: string | null; robots_meta?: string | null };
type LlmCategory = { slug: string; name: string; description?: string | null };
type LlmPost = { content_html?: string; robots_meta?: string | null };
type Fetcher = typeof fetch;

type PublishedPage = { items: LlmPostSummary[]; total: number };
export const readPage = (search: URLSearchParams): number | null => {
  const params = search.getAll("page");
  if (!params.length) return 1;
  const input = params[0];
  if (params.length !== 1 || !input || !/^[1-9]\d{0,6}$/.test(input)) return null;
  const page = Number(input);
  return page <= maxPage ? page : null;
};

function plainLine(input: string) {
  return input.replace(/\s+/g, " ").trim();
}
function md(input: string) {
  return plainLine(input).replace(/[\\[\]`*_<>]/g, "\\$&");
}
function articlePath(site: string, slug: string) {
  return site.replace(/\/$/, "") + "/blog/" + encodeURIComponent(slug);
}
function routePath(site: string, route: string, page: number) {
  return site.replace(/\/$/, "") + route + (page === 1 ? "" : "?page=" + page);
}
function navigation(site: string, route: string, page: number, total: number, limit: number) {
  const pages = Math.max(1, Math.min(maxPage, Math.ceil(total / limit)));
  const nav = ["## Archive navigation", "Page " + page + " of " + pages + "."];
  if (page > 1) nav.push("- [Previous page](" + routePath(site, route, page - 1) + ")");
  if (page < pages) nav.push("- [Next page](" + routePath(site, route, page + 1) + ")");
  return nav;
}

type Node = DefaultTreeAdapterMap["node"];
export function articlePlainText(html: string) {
  const raw = html.slice(0, rawHtmlLimit);
  const fragment = parseFragment(raw);
  const out: string[] = [];
  const pending: (Node | null)[] = [...fragment.childNodes].reverse();
  while (pending.length) {
    const node = pending.pop();
    if (node === null) {
      out.push("\n");
      continue;
    }
    if (!node) continue;
    if ("tagName" in node && (exclude.has(node.tagName) || node.attrs.some(a => a.name === "hidden" || (a.name === "aria-hidden" && a.value === "true")))) continue;
    if ("tagName" in node && breaks.has(node.tagName)) {
      out.push("\n");
      pending.push(null);
    }
    if (node.nodeName === "#text" && "value" in node) out.push(node.value);
    if ("childNodes" in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) {
        const child = node.childNodes[i];
        if (child) pending.push(child);
      }
    }
  }
  const text = out.join("").split(/\r?\n/).map(plainLine).filter(Boolean).join("\n\n");
  const encoded = new TextEncoder().encode(text);
  return {
    text: encoded.length > articleByteLimit
      ? new TextDecoder().decode(encoded.subarray(0, articleByteLimit)).replace(/\uFFFD$/, "").trimEnd()
      : text,
    truncated: html.length > rawHtmlLimit || encoded.length > articleByteLimit
  };
}

const isIndexable = (robots?: string | null) => !robots?.toLowerCase().split(/[\s,]+/).includes("noindex");
function isValidSummary(input: unknown): input is LlmPostSummary {
  if (!input || typeof input !== "object") return false;
  const row = input as Partial<LlmPostSummary>;
  return typeof row.slug === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(row.slug) &&
    typeof row.title === "string" && !!row.title.trim() && typeof row.excerpt === "string";
}

export async function loadPublishedPage(apiBase: string, page: number, limit: number, fetcher: Fetcher = fetch): Promise<PublishedPage> {
  const response = await fetcher(apiBase + "/api/posts?page=" + page + "&limit=" + limit, {
    cache: "no-store", signal: AbortSignal.timeout(5000), redirect: "error"
  });
  if (!response.ok) throw new Error("Published article index is unavailable");
  const data: unknown = await response.json();
  if (!data || typeof data !== "object" || !("items" in data) || !Array.isArray(data.items) ||
      !("total" in data) || typeof data.total !== "number" || !Number.isSafeInteger(data.total) || data.total < 0 ||
      data.items.length > limit || !data.items.every(isValidSummary)) {
    throw new Error("Published article index is invalid");
  }
  return { items: data.items, total: data.total };
}

export async function loadCategories(apiBase: string, fetcher: Fetcher = fetch): Promise<LlmCategory[]> {
  try {
    const response = await fetcher(apiBase + "/api/categories", { cache: "no-store", signal: AbortSignal.timeout(3000), redirect: "error" });
    const data = response.ok ? await response.json() as { items?: LlmCategory[] } : null;
    return Array.isArray(data?.items)
      ? data.items.filter(c => c && typeof c.name === "string" && typeof c.slug === "string").slice(0, 100)
      : [];
  } catch {
    return [];
  }
}

export async function loadArticle(apiBase: string, item: LlmPostSummary, fetcher: Fetcher = fetch): Promise<LlmPost | null> {
  const response = await fetcher(apiBase + "/api/posts/" + encodeURIComponent(item.slug), {
    cache: "no-store", signal: AbortSignal.timeout(5000), redirect: "error"
  });
  if (response.status === 404 || response.status === 410) return null;
  if (!response.ok) throw new Error("Published article detail is unavailable");
  const data = await response.json() as { post?: LlmPost };
  if (!data?.post || typeof data.post.content_html !== "string") throw new Error("Published article detail is invalid");
  return data.post;
}
function boundedLine(input: string, limit = 500) {
  return md(input.slice(0, limit));
}
export function renderIndex(site: string, page: number, posts: PublishedPage, categories: LlmCategory[]) {
  const base = site.replace(/\/$/, "");
  const rows = posts.items.filter(p => isIndexable(p.robots_meta)).map(p =>
    "- [" + boundedLine(p.title, 200) + "](" + articlePath(site, p.slug) + ")" + (p.excerpt.trim() ? ": " + boundedLine(p.excerpt) : "")
  );
  return [
    "# ContentFlow", "", "## Core pages",
    "- [Home](" + base + "/)", "- [About](" + base + "/about)", "- [Contact](" + base + "/contact)",
    "- [Article text archive](" + base + "/llms-full.txt)", "", "## Categories",
    ...categories.map(c => "- [" + boundedLine(c.name, 200) + "](" + base + "/category/" + encodeURIComponent(c.slug) + ")" + (c.description ? ": " + boundedLine(c.description) : "")),
    "", "## Published articles", ...rows, "", ...navigation(site, "/llms.txt", page, posts.total, indexPageSize)
  ].join("\n") + "\n";
}

export async function renderFullIndex(site: string, page: number, posts: PublishedPage, detail: (item: LlmPostSummary) => Promise<LlmPost | null>) {
  const sections = [
    "# ContentFlow - Article Text Archive", "",
    "- [Article link index](" + routePath(site, "/llms.txt", 1) + ")", "",
    ...navigation(site, "/llms-full.txt", page, posts.total, textPageSize), ""
  ];
  // Limit each batch to three API calls while preserving the published order.
  for (let start = 0; start < posts.items.length; start += 3) {
    const entries = posts.items.slice(start, start + 3);
    const values = await Promise.all(entries.map(item => isIndexable(item.robots_meta) ? detail(item) : null));
    for (const [index, item] of entries.entries()) {
      const value = values[index];
      if (!value || !isIndexable(value.robots_meta)) continue;
      const { text, truncated } = articlePlainText(value.content_html || "");
      const url = articlePath(site, item.slug);
      sections.push("## " + boundedLine(item.title, 200), "URL: " + url);
      if (item.category_name) sections.push("Category: " + boundedLine(item.category_name, 200));
      if (item.author_name) sections.push("Author: " + boundedLine(item.author_name, 200));
      sections.push("");
      if (text) sections.push(text);
      else if (item.excerpt.trim()) sections.push("Excerpt: " + boundedLine(item.excerpt));
      if (truncated) sections.push("", "[Read the complete article](" + url + ")");
      sections.push("");
    }
  }
  return sections.join("\n") + "\n";
}
