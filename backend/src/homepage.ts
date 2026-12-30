import { z } from "zod";
import { validSeoUrl } from "./seo-editor-options.js";

const visible = z.boolean().default(true);
const label = (fallback: string) => z.string().trim().min(1).max(100).default(fallback);
const selection = (limit: number) => z.array(z.number().int().min(1).max(2147483647)).max(limit)
  .refine((ids) => new Set(ids).size === ids.length, "Choose each item only once").default([]);

export const homepageSchema = z.object({
  hero: z.object({
    visible,
    postId: z.number().int().min(1).max(2147483647).nullable().default(null),
    tabsVisible: visible,
    popularLabel: label("Popular"),
    recentLabel: label("Recent"),
    popularIds: selection(4),
    recentIds: selection(4)
  }).prefault({}),
  editors: z.object({ visible, title: label("Editor’s Pick"), postIds: selection(5) }).prefault({}),
  latest: z.object({
    visible,
    title: label("Latest Posts"),
    searchTitle: label("Search Results for"),
    matchingTitle: label("Matching Articles"),
    emptyText: z.string().trim().min(1).max(200).default("No published articles matched your query."),
    layout: z.enum(["list", "grid"]).default("list"),
    limit: z.number().int().min(1).max(24).default(12),
    postIds: selection(24)
  }).prefault({}),
  blogArchive: z.object({
    layout: z.enum(["list", "grid"]).default("grid"),
    limit: z.number().int().min(1).max(50).default(8)
  }).prefault({}),
  sidebar: z.object({
    visible,
    about: z.object({
      visible,
      text: z.string().trim().max(500).nullable().default(null),
      showSocial: visible
    }).prefault({}),
    popular: z.object({ visible, title: label("Popular Posts"), postIds: selection(3) }).prefault({}),
    adVisible: visible,
    topics: z.object({ visible, title: label("Explore Topics"), categoryIds: selection(30) }).prefault({}),
    newsletter: z.object({
      visible,
      title: label("Newsletter"),
      headline: z.string().trim().max(160).nullable().default(null),
      placeholder: label("Email address..."),
      buttonLabel: label("Sign Up"),
      privacyText: z.string().trim().max(160).default("By signing up, you agree to our"),
      privacyLabel: label("Privacy Policy"),
      privacySlug: z.string().regex(/^[a-z0-9-]+$/).max(255).nullable().default("privacy-policy")
    }).prefault({}),
    tags: z.object({ visible, title: label("Tag Clouds"), tagIds: selection(30) }).prefault({})
  }).prefault({}),
  seo: z.object({
    title: z.string().trim().min(1).max(255).default("ContentFlow — Minimal Blog & Magazine"),
    description: z.string().trim().min(1).max(500).default("Featured editorial stories, lifestyle guides, inspiration, and culture on ContentFlow."),
    socialTitle: z.string().trim().max(255).default(""),
    socialDescription: z.string().trim().max(500).default(""),
    socialImage: z.string().trim().max(500).refine(value => validSeoUrl(value), "Use an HTTP(S) or site-relative image URL.").default(""),
    blogTitle: z.string().trim().min(1).max(255).default("Blog"),
    blogDescription: z.string().trim().min(1).max(500).default("Explore all published articles, tutorials, and editorial stories on ContentFlow."),
    blogSocialTitle: z.string().trim().max(255).default(""),
    blogSocialDescription: z.string().trim().max(500).default(""),
    blogSocialImage: z.string().trim().max(500).refine(value => validSeoUrl(value), "Use an HTTP(S) or site-relative image URL.").default("")
  }).prefault({})
}).strict();

export type HomepageConfig = z.infer<typeof homepageSchema>;

export function readHomepageConfig(settings: {
  homepage?: unknown;
  show_hero?: unknown;
  show_editors_pick?: unknown;
  show_sidebar?: unknown;
  blog_layout?: unknown;
}): HomepageConfig {
  const saved = homepageSchema.safeParse(settings.homepage);
  if (saved.success) return saved.data;
  return homepageSchema.parse({
    hero: { visible: settings.show_hero !== false },
    editors: { visible: settings.show_editors_pick !== false },
    latest: { layout: settings.blog_layout === "grid" ? "grid" : "list" },
    sidebar: { visible: settings.show_sidebar !== false }
  });
}

export function homepagePostIds({ hero, editors, latest, sidebar }: HomepageConfig): number[] {
  return [...new Set([
    ...(hero.postId === null ? [] : [hero.postId]),
    ...hero.popularIds, ...hero.recentIds, ...editors.postIds, ...latest.postIds, ...sidebar.popular.postIds
  ])];
}
