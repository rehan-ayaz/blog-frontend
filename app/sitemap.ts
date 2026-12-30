import type { MetadataRoute } from "next";
import { loadPublicSitemap } from "@/lib/public-sitemap";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const data = await loadPublicSitemap();
  return [
    ...data.homepage.map(entry => ({ ...entry, changeFrequency: "daily" as const, priority: 1 })),
    ...data.blog.map(entry => ({ ...entry, changeFrequency: "daily" as const, priority: 0.9 })),
    ...data.groups.pages.map(entry => ({ ...entry, changeFrequency: "monthly" as const, priority: 0.7 })),
    ...data.groups.categories.map(entry => ({ ...entry, changeFrequency: "weekly" as const, priority: 0.8 })),
    ...data.groups.tags.map(entry => ({ ...entry, changeFrequency: "weekly" as const, priority: 0.6 })),
    ...data.groups.authors,
    ...data.groups.posts.map(entry => ({ ...entry, changeFrequency: "weekly" as const, priority: 0.9 })),
  ];
}