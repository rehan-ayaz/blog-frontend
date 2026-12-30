export interface CodeTargetRules {
  contentTypes?: string[];
  pageSlugs?: string[];
  postSlugs?: string[];
  categorySlugs?: string[];
  includePaths?: string[];
  excludePaths?: string[];
}

export interface ActiveCodeSnippet {
  id: number;
  name: string;
  code_type: "html" | "css" | "js";
  code_content: string;
  placement: "head" | "body_start" | "body_end";
  target_scope: "entire_site" | "public_only" | "selected_pages";
  target_rules: CodeTargetRules;
  loading_strategy: "normal" | "async" | "defer";
  updated_at: string;
}

export interface ActiveCodeIntegration {
  id: number;
  provider: "google_analytics" | "google_tag_manager" | "meta_pixel" | "google_search_console" | "chat_widget" | "custom";
  configuration: {
    measurementId?: string;
    containerId?: string;
    pixelId?: string;
    verificationMethod?: string;
    verificationToken?: string;
    providerName?: string;
    widgetCode?: string;
    customCode?: string;
    codeType?: "html" | "css" | "js";
    loadingStrategy?: "normal" | "async" | "defer";
    placement?: "head" | "body_start" | "body_end";
    targetScope?: "entire_site" | "public_only" | "selected_pages";
    targetRules?: CodeTargetRules;
  };
  updated_at: string;
}

export interface ActiveCodeManagerPayload {
  enabled: boolean;
  duplicateIntegrationCheck?: boolean;
  defaultJsStrategy?: "normal" | "async" | "defer";
  snippets: ActiveCodeSnippet[];
  integrations: ActiveCodeIntegration[];
}

function normalizePath(p: string): string {
  const clean = (p || "/").split("?")[0]?.split("#")[0] || "/";
  if (clean.length > 1 && clean.endsWith("/")) return clean.slice(0, -1);
  return clean.startsWith("/") ? clean : `/${clean}`;
}

function pathMatchesPattern(pathname: string, rawPattern: string): boolean {
  const pattern = rawPattern.trim();
  if (!pattern) return false;
  if (pattern.endsWith("*")) {
    const prefix = normalizePath(pattern.slice(0, -1));
    return pathname === prefix || pathname.startsWith(prefix);
  }
  return pathname === normalizePath(pattern);
}

export function resolvePathContentType(pathname: string, hasSearchQuery: boolean): string {
  const path = normalizePath(pathname);
  if (hasSearchQuery) return "search";
  if (path === "/") return "homepage";
  if (path === "/blog") return "blog_listing";
  if (path.startsWith("/blog/")) return "blog_post";
  if (path.startsWith("/category/")) return "blog_category";
  if (path.startsWith("/tag/")) return "tag_archive";
  if (path.startsWith("/author/")) return "author_profile";
  if (path.startsWith("/forms/")) return "static_page";
  return "static_page";
}

export function matchesCodeTarget(
  rawPathname: string,
  hasSearchQuery: boolean,
  scope: "entire_site" | "public_only" | "selected_pages" = "public_only",
  rules: CodeTargetRules = {}
): boolean {
  const pathname = normalizePath(rawPathname);
  if (pathname.startsWith("/admin")) return false;

  // Exclude rules always win over include rules
  if (Array.isArray(rules.excludePaths) && rules.excludePaths.some((p) => pathMatchesPattern(pathname, p))) {
    return false;
  }

  if (scope === "entire_site" || scope === "public_only") {
    return true;
  }

  // Selected Pages matching
  const contentType = resolvePathContentType(pathname, hasSearchQuery);
  if (Array.isArray(rules.contentTypes) && rules.contentTypes.includes(contentType)) {
    return true;
  }
  if (Array.isArray(rules.includePaths) && rules.includePaths.some((p) => pathMatchesPattern(pathname, p))) {
    return true;
  }
  if (Array.isArray(rules.pageSlugs)) {
    for (const slug of rules.pageSlugs) {
      const cleanSlug = slug.trim().replace(/^\/+/, "");
      if (cleanSlug && pathname === `/${cleanSlug}`) return true;
    }
  }
  if (Array.isArray(rules.postSlugs) && pathname.startsWith("/blog/")) {
    const currentPostSlug = pathname.slice("/blog/".length);
    if (rules.postSlugs.some((s) => s.trim() === currentPostSlug)) return true;
  }
  if (Array.isArray(rules.categorySlugs) && pathname.startsWith("/category/")) {
    const currentCatSlug = pathname.slice("/category/".length);
    if (rules.categorySlugs.some((s) => s.trim() === currentCatSlug)) return true;
  }
  return false;
}

export interface ParsedMetaTag {
  name?: string;
  property?: string;
  content: string;
}

export interface ParsedLinkTag {
  rel: string;
  href: string;
  type?: string;
}

export function extractDeclarativeHeadTags(html: string): {
  metas: ParsedMetaTag[];
  links: ParsedLinkTag[];
} {
  const metas: ParsedMetaTag[] = [];
  const links: ParsedLinkTag[] = [];

  for (const m of html.matchAll(/<meta\b([^>]*)>/gi)) {
    const attrs = m[1] || "";
    const name = attrs.match(/\bname=["']([^"']+)["']/i)?.[1];
    const property = attrs.match(/\bproperty=["']([^"']+)["']/i)?.[1];
    const content = attrs.match(/\bcontent=["']([^"']*)["']/i)?.[1] ?? "";
    if ((name || property) && content !== undefined) {
      metas.push({ name, property, content });
    }
  }

  for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = m[1] || "";
    const rel = attrs.match(/\brel=["']([^"']+)["']/i)?.[1];
    const href = attrs.match(/\bhref=["']([^"']+)["']/i)?.[1];
    const type = attrs.match(/\btype=["']([^"']+)["']/i)?.[1];
    if (rel && href) {
      links.push({ rel, href, type });
    }
  }

  return { metas, links };
}
