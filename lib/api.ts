import { internalApiOrigin } from "./server-api-origin";
import type { FormFieldDef, FormSettingsDef, FormStepDef, FormStylingDef } from "@/lib/forms";
import { cache } from "react";
import { emptyGoogleConfig, publicGoogleConfig, type PublicGoogleConfig } from "@/backend/src/google/contracts";
import type { ActiveCodeManagerPayload } from "./code-manager";
import type { CategoryItem, CommentItem, PageItem, PostDetail, PostSummary, PublicMenuLocations, PublicSettings, TagItem } from "./types";

const API_BASE = internalApiOrigin;

export class PublicContentUnavailableError extends Error {
  constructor() {
    super("Content is temporarily unavailable. Please try again shortly.");
    this.name = "PublicContentUnavailableError";
  }
}

const PUBLIC_CONTENT_TIMEOUT_MS = 12_000;

async function fetchJson<T>(path: string, tags: string[], notFound?: T, fresh = false, timeoutMs?: number): Promise<T | null> {
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...(fresh ? { cache: "no-store" as const } : { next: { revalidate: 60, tags } }),
      signal: AbortSignal.timeout(timeoutMs ?? PUBLIC_CONTENT_TIMEOUT_MS)
    });
    if (res.status === 404 && notFound !== undefined) return notFound;
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function getPublishedPosts(params?: {
  category?: string;
  tag?: string;
  author?: number;
  search?: string;
  page?: number;
  limit?: number;
  ids?: number[];
}): Promise<{ items: PostSummary[]; total: number }> {
  const sp = new URLSearchParams();
  if (params?.category) sp.set("category", params.category);
  if (params?.tag) sp.set("tag", params.tag);
  if (params?.author) sp.set("author", String(params.author));
  if (params?.search) sp.set("search", params.search);
  if (params?.page) sp.set("page", String(params.page));
  if (params?.limit) sp.set("limit", String(params.limit));
  if (params?.ids?.length) sp.set("ids", params.ids.join(","));

  return readPublishedPostsForRender(sp.toString());
}

// Fresh per request; identical queries share a read only during one React server render.
const readPublishedPostsForRender = cache(async (query: string): Promise<{ items: PostSummary[]; total: number }> => {
  const data = await fetchJson<{ items: PostSummary[]; total: number }>(
    `/api/posts?${query}`,
    ["posts"],
    undefined,
    true,
    PUBLIC_CONTENT_TIMEOUT_MS
  );
  // A successfully returned empty list is real data, but a failed request
  // is not an empty list and must never expose demo posts.
  if (!data || !Array.isArray(data.items) || !Number.isFinite(data.total) || data.total < 0) {
    throw new PublicContentUnavailableError();
  }
  return data;
});

// React cache deduplicates metadata and body reads within the same server render only.
export const getPostBySlug = cache(async (
  slug: string
): Promise<{ post: PostDetail; comments: CommentItem[]; tags?: TagItem[]; related?: PostSummary[] } | null> => {
  const data = await fetchJson<{ post: PostDetail; comments: CommentItem[]; tags?: TagItem[]; related?: PostSummary[] } | false>(
    `/api/posts/${encodeURIComponent(slug)}`,
    ["posts", `post:${slug}`],
    false,
    true,
    PUBLIC_CONTENT_TIMEOUT_MS
  );
  // Only a confirmed API 404 is a genuine missing article.
  if (data === false) return null;
  if (!data || !data.post || !Array.isArray(data.comments)) {
    throw new PublicContentUnavailableError();
  }
  return data;
});

export const getAuthorById = cache(async (id: number): Promise<{
  author: { id: number; name: string; role: string; avatar_url: string; bio: string; seo_controls?: unknown };
  posts: PostSummary[];
} | null> => {
  return fetchJson(`/api/authors/${id}`, ["posts", "users"]);
});

export const getCategories = cache(async (): Promise<CategoryItem[]> => {
  const data = await fetchJson<{ items: CategoryItem[] }>("/api/categories", ["categories"], undefined, false, PUBLIC_CONTENT_TIMEOUT_MS);
  if (!data || !Array.isArray(data.items)) throw new PublicContentUnavailableError();
  return data.items;
});

export const getTags = cache(async (): Promise<TagItem[]> => {
  const data = await fetchJson<{ items: TagItem[] }>("/api/tags", ["tags"]);
  return data?.items ?? [];
});

export const getPageBySlug = cache(async (slug: string): Promise<PageItem | null> => {
  const data = await fetchJson<{ page: PageItem }>(`/api/pages/${encodeURIComponent(slug)}`, ["pages", `page:${slug}`]);
  return data?.page ?? null;
});

export const getPublicMenus = cache(async (): Promise<PublicMenuLocations> => {
  const data = await fetchJson<{ locations: PublicMenuLocations }>("/api/menus/locations", ["menus"]);
  return data?.locations ?? { header: null, footer: null, mobile: null };
});

export const getPublicSettings = cache(async (): Promise<PublicSettings> => {
  // CMS image visibility and other settings must reflect saved changes immediately.
  let data: { settings: PublicSettings } | null = null;
  try {
    const response = await fetch(`${API_BASE}/api/settings/public?view=current`, { cache: "no-store", signal:AbortSignal.timeout(PUBLIC_CONTENT_TIMEOUT_MS) });
    if (response.ok) data = await response.json() as { settings: PublicSettings };
  } catch { /* use the existing defaults if the API is temporarily unavailable */ }
  return (
    data?.settings ?? {
      site_title: "ContentFlow — Minimal Blog & Magazine",
      site_description: "Modern editorial blogging platform.",
      seo_robots_index: false
    }
  );
});

export async function getGoogleSiteConfig(): Promise<PublicGoogleConfig> {
  try {
    const response = await fetch(`${API_BASE}/api/google/site-config`, { cache: "no-store", signal: AbortSignal.timeout(2500) });
    if (response.ok) {
      const config = publicGoogleConfig.safeParse(await response.json());
      if (config.success) return config.data;
    }
  } catch {
    return emptyGoogleConfig;
  }
  return emptyGoogleConfig;
}

export async function getActiveCodeManagerPayload(): Promise<ActiveCodeManagerPayload> {
  const data = await fetchJson<ActiveCodeManagerPayload>("/api/public/code-manager/active", ["code-manager", "settings"]);
  return data ?? { enabled: false, snippets: [], integrations: [] };
}

export type PublicFormPayload = {
  form: { slug: string; name: string; description: string; settings: Partial<FormSettingsDef>; styling: Partial<FormStylingDef> };
  steps: FormStepDef[];
  fields: FormFieldDef[];
};

export async function getCurrentContactForm(): Promise<PublicFormPayload | null> {
  return fetchJson<PublicFormPayload>("/api/forms/contact/current", [], undefined, true);
}