/** Shared by the admin permission picker, external API docs and authorization. */
export const postFieldCatalog = [
  {
    "id": "title",
    "label": "Title",
    "group": "Content",
    "editable": true
  },
  {
    "id": "slug",
    "label": "Slug",
    "group": "Content",
    "editable": true
  },
  {
    "id": "excerpt",
    "label": "Excerpt",
    "group": "Content",
    "editable": true
  },
  {
    "id": "content_html",
    "label": "Post body",
    "group": "Content",
    "editable": true
  },
  {
    "id": "post_format",
    "label": "Post format",
    "group": "Content",
    "options": [
      "standard",
      "video",
      "audio",
      "gallery"
    ],
    "editable": true
  },
  {
    "id": "featured_image",
    "label": "Featured image",
    "group": "Content",
    "source": "Link or media ID",
    "editable": true
  },
  {
    "id": "author_id",
    "label": "Author",
    "group": "Organization",
    "source": "Active CMS authors",
    "editable": true
  },
  {
    "id": "category_id",
    "label": "Category",
    "group": "Organization",
    "source": "CMS categories",
    "editable": true
  },
  {
    "id": "tag_ids",
    "label": "Tags",
    "group": "Organization",
    "source": "CMS tags",
    "editable": true
  },
  {
    "id": "is_featured",
    "label": "Hero Featured",
    "group": "Display",
    "editable": true
  },
  {
    "id": "is_editors_pick",
    "label": "Editor's Pick",
    "group": "Display",
    "editable": true
  },
  {
    "id": "is_trending",
    "label": "Trending",
    "group": "Display",
    "editable": true
  },
  {
    "id": "reading_time",
    "label": "Reading time",
    "group": "Display",
    "editable": true
  },
  {
    "id": "show_toc",
    "label": "Show table of contents",
    "group": "Display",
    "editable": true
  },
  {
    "id": "comments_enabled",
    "label": "Allow comments",
    "group": "Display",
    "editable": true
  },
  {
    "id": "status",
    "label": "Status",
    "group": "Workflow",
    "options": [
      "draft",
      "pending",
      "published",
      "scheduled",
      "archived",
      "trash"
    ],
    "editable": false
  },
  {
    "id": "published_at",
    "label": "Publication date",
    "group": "Workflow",
    "editable": false
  },
  {
    "id": "created_at",
    "label": "Created date",
    "group": "Workflow",
    "editable": false
  },
  {
    "id": "updated_at",
    "label": "Updated date",
    "group": "Workflow",
    "editable": false
  },
  {
    "id": "meta_title",
    "label": "Meta title",
    "group": "SEO",
    "editable": true
  },
  {
    "id": "meta_description",
    "label": "Meta description",
    "group": "SEO",
    "editable": true
  },
  {
    "id": "focus_keyword",
    "label": "Focus keyword",
    "group": "SEO",
    "editable": true
  },
  {
    "id": "secondary_keywords",
    "label": "Secondary keywords",
    "group": "SEO",
    "editable": true
  },
  {
    "id": "robots_meta",
    "label": "Robots meta",
    "group": "SEO",
    "options": [
      "index,follow",
      "noindex,follow",
      "noindex,nofollow"
    ],
    "editable": true
  },
  {
    "id": "canonical_url",
    "label": "Canonical URL",
    "group": "SEO",
    "editable": true
  },
  {
    "id": "og_title",
    "label": "Open Graph title",
    "group": "SEO",
    "editable": true
  },
  {
    "id": "og_description",
    "label": "Open Graph description",
    "group": "SEO",
    "editable": true
  },
  {
    "id": "og_image",
    "label": "Social sharing image",
    "group": "SEO",
    "source": "Link or media ID",
    "editable": true
  },
  {
    "id": "twitter_card",
    "label": "Twitter / X card",
    "group": "SEO",
    "options": [
      "summary_large_image",
      "summary"
    ],
    "editable": true
  },
  {
    "id": "schema_type",
    "label": "Schema markup type",
    "group": "SEO",
    "options": [
      "BlogPosting",
      "Article",
      "NewsArticle",
      "VideoObject",
      "Automatic",
      "Disabled"
    ],
    "editable": true
  },
  {
    "id": "custom_schema_json",
    "label": "Custom JSON-LD",
    "group": "SEO",
    "editable": true
  },
  {
    "id": "faqs",
    "label": "FAQ questions and answers",
    "group": "SEO",
    "editable": true
  }
] as const;
export type PostField = typeof postFieldCatalog[number]["id"];

export const postFieldPermission = (action: "read" | "write", field: PostField) =>
  `posts:fields:${action}:${field}` as const;
export const postFieldPermissions = postFieldCatalog.flatMap(field => [
  postFieldPermission("read", field.id),
  ...(field.editable ? [postFieldPermission("write", field.id)] : [])
]);

const aliases: Record<string, PostField> = {
  featured_media_id: "featured_image", og_media_id: "og_image",
  category_name: "category_id", category_slug: "category_id",
  author_name: "author_id", tags: "tag_ids"
};
const allFields = new Set<string>(postFieldCatalog.map(field => field.id));
const writable = new Set<string>(postFieldCatalog.filter(field => field.editable).map(field => field.id));
export function hasPostField(grants: readonly string[], action: "read" | "write", key: string) {
  const id = Object.hasOwn(aliases, key) ? aliases[key]! : key as PostField;
  return (action === "write" ? writable : allFields).has(id) && grants.includes(postFieldPermission(action, id));
}
export function canWritePostFields(grants: readonly string[], body: Record<string, unknown>) {
  return Object.keys(body).every(key => hasPostField(grants, "write", key));
}
function projectPost(value: unknown, grants: readonly string[], operationReceipt: boolean) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([key]) =>
    (operationReceipt && key === "id") || (grants.includes("posts:read") && (key === "id" || hasPostField(grants, "read", key)))));
}
export function projectPostResponse(input: unknown, grants: readonly string[], receipt: boolean) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid post response");
  const {post,items,total,page,limit,counts,ok} = input as Record<string, unknown>;
  if (Array.isArray(items)) return {
    items: items.map(item => projectPost(item, grants, false)), total, page, limit,
    ...(hasPostField(grants, "read", "status") ? {counts} : {})
  };
  if (post) return {post: projectPost(post, grants, receipt)};
  if (ok === true) return {ok};
  throw new Error("Invalid post response");
}
export function postFieldOptions<const T extends PostField>(id: T) {
  return (postFieldCatalog.find(field => field.id === id) as Extract<typeof postFieldCatalog[number], {id:T}>);
}
