export interface FaqItem {
  question: string;
  answer: string;
  visible?: boolean;
}

export interface PostSummary {
  id: number;
  title: string;
  slug: string;
  excerpt: string;
  featured_image: string;
  is_featured: boolean;
  is_editors_pick: boolean;
  is_trending: boolean;
  post_format: "standard" | "video" | "audio" | "gallery";
  reading_time: number;
  views_count?: number;
  author_id?: number | null;
  published_at: string | null;
  category_name: string | null;
  category_slug: string | null;
  author_name: string | null;
  author_avatar: string | null;
}

export interface PostDetail extends PostSummary {
  seo_options?: import("@/backend/src/seo-editor-options").SeoEditorOptions;
  featured_image_alt?: string | null;
  content_html: string;
  show_toc?: boolean;
  meta_title: string;
  meta_description: string;
  canonical_url: string;
  focus_keyword?: string;
  secondary_keywords?: string;
  robots_meta?: string;
  og_title?: string;
  og_description?: string;
  og_image?: string;
  twitter_card?: string;
  schema_type?: "Automatic" | "BlogPosting" | "Article" | "NewsArticle" | "VideoObject" | "Disabled";
  updated_at?: string;
  custom_schema_json?: string;
  comments_enabled?: boolean;
  faqs: FaqItem[];
  author_bio: string | null;
}

export interface CommentItem {
  id: number;
  author_name: string;
  content: string;
  created_at: string;
  parent_id: number | null;
}

export interface CategoryItem {
  seo_controls?: unknown;
  id: number;
  name: string;
  slug: string;
  description: string;
  parent_id?: number | null;
  parent_name?: string | null;
  image_url?: string;
  meta_title?: string;
  meta_description?: string;
  post_count: number;
}

import type {
  FooterConfig,
  HeaderConfig,
  SiteContactConfig,
  SocialLinkItem
} from "@/backend/src/site-config";

export interface TagItem {
  seo_controls?: unknown;
  id: number;
  name: string;
  slug: string;
  description?: string;
  meta_title?: string;
  meta_description?: string;
  post_count?: number;
  published_post_count?: number;
}

export interface PageItem {
  featured_image_alt?: string | null;
  seo_options?: import("@/backend/src/seo-editor-options").SeoEditorOptions;
  id: number;
  ancestors?: Array<{ title: string; slug: string }>;
  schema_type?: "Automatic" | "WebPage" | "AboutPage" | "ContactPage" | "Disabled";
  custom_schema_json?: string;
  faqs?: FaqItem[];
  title: string;
  slug: string;
  content_html: string;
  featured_image: string;
  template?: "default" | "full-width" | "landing";
  meta_title: string;
  meta_description: string;
  focus_keyword?: string;
  secondary_keywords?: string;
  robots_meta?: string;
  og_title?: string;
  og_description?: string;
  og_image?: string;
  status: string;
  updated_at: string;
}

export interface PublicSettings {
  "listing_seo:homepage:0"?: unknown;
  "listing_seo:blog:0"?: unknown;
  schema_config?: import("@/backend/src/seo-schema").SchemaSettings;
  comments_global_enabled?: boolean;
  article_reader?: unknown;
  homepage?: unknown;
  site_title?: string;
  site_description?: string;
  favicon_url?: string;
  logo_url?: string;
  dark_favicon_url?: string;
  dark_logo_url?: string;
  custom_css?: string;
  blog_layout?: "list" | "grid";
  show_sidebar?: boolean;
  show_hero?: boolean;
  show_editors_pick?: boolean;
  custom_head_code?: string;
  seo_robots_index?: boolean;
  robots_txt?: string;
  design_system?: unknown;
  header_config?: HeaderConfig;
  footer_config?: FooterConfig;
  social_links?: SocialLinkItem[];
  site_contact?: SiteContactConfig;
}

export interface DbMenuItem {
  id: number;
  menu_id: number;
  parent_id: number | null;
  sort_order: number;
  content_type: "page" | "post" | "category" | "tag" | "custom";
  content_ref_id: number | null;
  label: string;
  original_title: string;
  url: string;
  title_attr: string;
  description: string;
  target: "_self" | "_blank";
  rel: string;
  external_indicator: boolean;
  css_class: string;
  icon: string;
  icon_position: "left" | "right";
  show_dropdown_indicator: boolean;
  badge_text: string;
  badge_style: "primary" | "new" | "popular" | "featured";
  enabled: boolean;
  vis_desktop: boolean;
  vis_tablet: boolean;
  vis_mobile: boolean;
  custom_attrs: Record<string, string>;
  mega_menu: boolean;
  mega_columns: number;
}

export interface PublicMenuLocation {
  id: number;
  name: string;
  items: DbMenuItem[];
}

export interface PublicMenuLocations {
  header: PublicMenuLocation | null;
  footer: PublicMenuLocation | null;
  mobile: PublicMenuLocation | null;
}
