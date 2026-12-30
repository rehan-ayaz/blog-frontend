import { analyzeSeo, type ContentKind, type SeoInput } from "@/backend/src/seo-analysis";
import { archiveSeoFields } from "./public-metadata";
import { resolveListingSeo } from "@/backend/src/seo-listing";

type ListingKind = Exclude<ContentKind, "post" | "page">;
export type ListingFields = { title: string; description?: string; path: string; image?: string | null; defaultSocialImage?: string; socialTitle?: string; socialDescription?: string; seoControls?: unknown; postCount?: number };
type Extra = Partial<Pick<SeoInput, "observation" | "sitemapListed" | "schemaPreview" | "schemaGeneration" | "globalSchemaJson" | "postCount" | "status" | "globalIndexEnabled" | "siteTitle" | "defaultSocialImage" | "robotsTxt" | "redirectConfigured">>;

// Use the exact public metadata projection. Template-driven listings are not
// articles: body length, focus phrases, and article headings are inapplicable.
export function analyzeListingSeo(kind: ListingKind, slug: string, fields: ListingFields, extra: Extra = {}) {
  const seo=resolveListingSeo({...fields,postCount:extra.postCount??fields.postCount,defaultSocialImage:extra.defaultSocialImage??fields.defaultSocialImage});
  return analyzeSeo({
    kind, slug, title: fields.title, metaTitle: seo.title, metaDescription: seo.description,
    canonicalUrl: seo.canonicalUrl, robotsMeta:seo.robotsMeta, status: "published", ogTitle: seo.ogTitle, ogDescription: seo.ogDescription,
    ogImage: seo.ogImage, featuredImage:fields.image??undefined, twitterCard: seo.twitterCard,
    twitterUseFacebook:seo.twitterUseFacebook,twitterTitle:seo.twitterTitle,twitterDescription:seo.twitterDescription,twitterImage:seo.twitterImage,...extra,postCount:extra.postCount??fields.postCount,
  });
}

export function homepageListingFields(seo: { title: string; description: string; socialTitle?: string; socialDescription?: string; socialImage?: string },seoControls?:unknown): ListingFields {
  return { ...seo, path: "/", image: seo.socialImage, seoControls };
}

export function blogListingFields(seo: { blogTitle: string; blogDescription: string; blogSocialTitle?: string; blogSocialDescription?: string; blogSocialImage?: string },seoControls?:unknown): ListingFields {
  return { title: seo.blogTitle, description: seo.blogDescription, path: "/blog", socialTitle: seo.blogSocialTitle, socialDescription: seo.blogSocialDescription, image: seo.blogSocialImage, seoControls };
}

export function analyzeArchiveSeo(kind: "category" | "tag", slug: string,
  archive: NonNullable<Parameters<typeof archiveSeoFields>[2]> & { post_count?: number; published_post_count?: number }, extra: Extra = {}) {
  return analyzeListingSeo(kind, slug, archiveSeoFields(kind, slug, archive), { ...extra, postCount: extra.postCount ?? archive.published_post_count ?? archive.post_count });
}
