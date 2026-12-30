import type { Metadata } from "next";
import { isPrivateIndexPath, privateRobots } from "./indexing-policy";
import { siteOriginAllowsIndex } from "./site-origin";
import { canonicalUrlInput, readSeoEditorOptions, resolveSeoTemplate } from "@/backend/src/seo-editor-options";
import type { PageItem, PostDetail } from "@/lib/types";
import { publishedSeoTitle } from "@/backend/src/seo-title";
import { optionalSocialImage, twitterShareImage } from "@/backend/src/seo-social";
import { readSchemaSettings } from "@/backend/src/seo-schema";
import { resolveListingSeo } from "@/backend/src/seo-listing";
export { optionalSocialImage } from "@/backend/src/seo-social";

type SocialInput = {
  title: string;
  siteTitle?: string;
  schemaConfig?: unknown;
  globalIndexEnabled?: boolean;
  seoControls?: unknown;
  postCount?: number;
  description?: string | undefined;
  path: string;
  socialTitle?: string | undefined;
  socialDescription?: string | undefined;
  image?: string | null | undefined;
  type?: "website" | "profile";
};



export function publicMetadata(input: SocialInput): Metadata {
  const {siteTitle,globalIndexEnabled,type="website",path}=input;
  const identity=readSchemaSettings(input.schemaConfig);
  const seo=resolveListingSeo({...input,defaultSocialImage:identity.default_social_image});
  return {
    title: siteTitle === undefined ? seo.title : { absolute: publishedSeoTitle(seo.title, siteTitle) },
    description: seo.description,
    alternates: { canonical: seo.canonicalUrl },
    ...(isPrivateIndexPath(path) ? { robots: privateRobots } : globalIndexEnabled !== undefined || input.seoControls || input.postCount !== undefined || !siteOriginAllowsIndex() ? {robots:{index:siteOriginAllowsIndex()&&globalIndexEnabled!==false&&!seo.robotsMeta.startsWith("noindex"),follow:!seo.robotsMeta.endsWith("nofollow")}} : {}),
    openGraph: { type, url: path, ...(identity.website_name ? { siteName: identity.website_name } : {}), title: seo.ogTitle, description: seo.ogDescription, images: seo.ogImage ? [{ url: seo.ogImage }] : undefined },
    twitter: { card: seo.twitterCard, title: seo.twitterTitle, description: seo.twitterDescription, images: seo.twitterImage ? [seo.twitterImage] : undefined }
  };
}

export const blogSeoFields = {
  title: "Blog",
  description: "Explore all published articles, tutorials, and editorial stories on ContentFlow.",
  path: "/blog",
};

export function authorSeoFields(author: { id: number; name: string; bio?: string | null; avatar_url?: string | null; seo_controls?: unknown }) {
  return {
    title: `${author.name} — Author`,
    description: author.bio || `Articles written by ${author.name}.`,
    path: "/author/" + author.id,
    image: author.avatar_url,
    type: "profile" as const, seoControls: author.seo_controls,
  };
}

export function formSeoFields(form: { name: string; slug: string; description?: string | null; seo_controls?: unknown }) {
  return { title: form.name, description: form.description?.trim() || undefined, path: "/forms/" + encodeURIComponent(form.slug), seoControls: form.seo_controls };
}

export function archiveSeoFields(kind: "category" | "tag", slug: string, archive?: {
  name?: string; meta_title?: string; meta_description?: string; description?: string; image_url?: string; seo_controls?: unknown; post_count?: number; published_post_count?: number;
}) {
  const label = archive?.name || slug.replace(/-/g, " ");
  return {
    title: archive?.meta_title || (kind === "tag" ? `#${label} Articles` : `${label} Articles`),
    description: archive?.meta_description || archive?.description || (kind === "tag"
      ? `Browse published articles tagged with ${label}.` : `Browse published ${label} articles on ContentFlow.`),
    path: `/${kind}/${encodeURIComponent(slug)}`,
    image: kind === "category" ? archive?.image_url : undefined, seoControls: archive?.seo_controls,
    postCount: kind === "tag" ? archive?.published_post_count ?? archive?.post_count : archive?.post_count,
  };
}

export function publicContentMetadata(
  content: Partial<Omit<PageItem, "schema_type"> & Omit<PostDetail, "schema_type">> & { schema_type?: PageItem["schema_type"] | PostDetail["schema_type"] },
  path: string,
  fallback: { title: string; description?: string },
  defaultNews = false,
  globalIndexEnabled = true,
  siteTitle?: string,
  schemaConfig?: unknown,
): Metadata {
  const options = readSeoEditorOptions(content.seo_options);
  const isPost = path.startsWith("/blog/");
  const context = { title: content.title || fallback.title, slug: content.slug || path.split("/").at(-1) || "", excerpt: content.excerpt };
  const title = resolveSeoTemplate(content.meta_title, context) || fallback.title;
  const description = resolveSeoTemplate(content.meta_description, context) || content.excerpt || fallback.description;
  const image = optionalSocialImage(content.og_image) || optionalSocialImage(content.featured_image) || optionalSocialImage(readSchemaSettings(schemaConfig).default_social_image);
  const metadata = publicMetadata({ title, siteTitle, schemaConfig, description, path, socialTitle: content.og_title, socialDescription: content.og_description, image });
  const robots = (content.robots_meta ?? "").toLowerCase().split(",").map(token => token.trim());
  const noSnippet = options.noSnippet || robots.includes("nosnippet");
  const canonical = canonicalUrlInput.safeParse(isPost ? content.canonical_url || "" : options.canonicalUrl || "");
  const useFacebook = options.twitterUseFacebook !== false;
  const twitterImage = twitterShareImage({ useFacebook, twitterImage: options.twitterImage, featuredImage: content.featured_image, ogImage: image });
  const card = isPost ? content.twitter_card : options.twitterCard;
  const isNews = content.schema_type === "NewsArticle" || (!content.schema_type || content.schema_type === "Automatic") && defaultNews;
  return {
    ...metadata,
    alternates: { canonical: canonical.success && canonical.data ? canonical.data : path },
    robots: {
      index: siteOriginAllowsIndex() && !isPrivateIndexPath(path) && globalIndexEnabled && !robots.includes("none") && !robots.includes("noindex"),
      follow: !isPrivateIndexPath(path) && !robots.includes("none") && !robots.includes("nofollow"),
      noarchive: options.noArchive || robots.includes("noarchive") || undefined,
      noimageindex: options.noImageIndex || robots.includes("noimageindex") || undefined,
      nosnippet: noSnippet || undefined,
      "max-snippet": noSnippet ? undefined : options.maxSnippet ?? undefined,
      "max-video-preview": options.maxVideoPreview ?? undefined,
      "max-image-preview": options.maxImagePreview ?? undefined,
    },
    openGraph: isPost ? { ...metadata.openGraph, type: "article", publishedTime: content.published_at || undefined } : metadata.openGraph,
    twitter: {
      card: card === "summary" || card === "summary_large_image" ? card : isPost || twitterImage ? "summary_large_image" : "summary",
      title: (useFacebook ? content.og_title?.trim() : options.twitterTitle) || title,
      description: (useFacebook ? content.og_description?.trim() : options.twitterDescription) || description,
      images: twitterImage ? [twitterImage] : undefined,
    },
    ...(isPost && isNews && options.noNewsIndex ? { other: { "googlebot-news": "noindex" } } : {}),
  };
}
