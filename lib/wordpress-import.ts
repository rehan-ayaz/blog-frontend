const wp = "http://wordpress.org/export/1.2/";
const content = "http://purl.org/rss/1.0/modules/content/";
const excerpt = "http://wordpress.org/export/1.2/excerpt/";

export const WORDPRESS_IMPORT_MAX_BYTES = 5 * 1024 * 1024;

type Term = { name: string; slug: string };
type WordPressImage = { url: string; name: string; alt_text: string };
export type WordPressPost = {
  title: string;
  slug: string;
  excerpt: string;
  content_html: string;
  featured_image: string | null;
  category: Term | null;
  tags: Term[];
  published_at: string | null;
  source_status: string;
  comments_enabled: boolean;
};

export function parseWordPressExport(xml: string) {
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) throw new Error("XML declarations for external documents or entities are unsupported.");
  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (document.getElementsByTagName("parsererror").length) throw new Error("The WordPress XML file is malformed.");
  const read = (node: Element, namespace: string | null, name: string) =>
    Array.from(node.children).find((child) => child.localName === name && child.namespaceURI === namespace)?.textContent?.trim() ?? "";
  const root = document.documentElement;
  const channel = root.localName === "rss" && root.namespaceURI === null
    ? Array.from(root.children).find((child) => child.localName === "channel" && child.namespaceURI === null)
    : undefined;
  if (!channel || read(channel, wp, "wxr_version") !== "1.2") {
    throw new Error("Choose a valid WordPress WXR 1.2 XML export.");
  }

  const slugify = (value: string, limit: number) => value.normalize("NFKD").replace(/\p{M}/gu, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, limit).replace(/-+$/g, "");
  const names = new Map<string, string>();
  const images = new Map<string, WordPressImage>();
  const items = Array.from(channel.children).filter((node) => node.namespaceURI === null && node.localName === "item");
  let attachments = 0;
  for (const item of items) {
    if (read(item, wp, "post_type") !== "attachment") continue;
    attachments++;
    const raw = read(item, wp, "attachment_url");
    if (!raw || raw.length > 2000 || !URL.canParse(raw)) continue;
    const url = new URL(raw);
    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password && url.href.length <= 2000) {
      names.set(read(item, wp, "post_id"), url.href);
      if (/\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i.test(url.pathname)) {
        const alt = Array.from(item.children).find((meta) =>
          meta.namespaceURI === wp && meta.localName === "postmeta" && read(meta, wp, "meta_key") === "_wp_attachment_image_alt");
        const name = read(item, null, "title") || url.pathname.split("/").at(-1) || "WordPress image";
        images.set(url.href, {
          url: url.href,
          name: name.slice(0, 255),
          alt_text: alt ? read(alt, wp, "meta_value").slice(0, 255) : ""
        });
      }
    }
  }

  const posts: WordPressPost[] = [];
  const counts = { total: 0, published: 0, draft: 0, trash: 0 };
  let skipped = 0;
  const used = new Set<string>();
  for (const item of items) {
    if (read(item, wp, "post_type") !== "post") continue;
    const status = read(item, wp, "status");
    counts.total++;
    if (status === "publish") counts.published++;
    if (status === "draft") counts.draft++;
    if (status === "trash") counts.trash++;
    const id = read(item, wp, "post_id");
    const title = read(item, null, "title") || "Untitled post";
    const slug = slugify(read(item, wp, "post_name") || title, 255) || (/^\d+$/.test(id) ? "wordpress-" + id : "");
    if (!slug || used.has(slug) || !["publish", "draft", "pending", "future"].includes(status) || read(item, wp, "post_password")) {
      skipped++;
      continue;
    }
    used.add(slug);
    const terms = Array.from(item.children).filter((term) => term.localName === "category" && term.namespaceURI === null);
    const toTerm = (term: Element): Term | null => {
      const name = term.textContent?.trim().slice(0, 100) || "";
      const slug = slugify(term.getAttribute("nicename") || name, 120);
      return name && slug ? { name, slug } : null;
    };
    const categories = terms.filter((term) => term.getAttribute("domain") === "category").map(toTerm);
    const tags = new Map<string, Term>();
    for (const term of terms.filter((term) => term.getAttribute("domain") === "post_tag")) {
      const tag = toTerm(term);
      if (tag) tags.set(tag.slug, tag);
    }
    const thumbnail = Array.from(item.children).find((meta) =>
      meta.namespaceURI === wp && meta.localName === "postmeta" && read(meta, wp, "meta_key") === "_thumbnail_id");
    const gmt = read(item, wp, "post_date_gmt");
    const date = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(gmt) ? Date.parse(gmt.replace(" ", "T") + "Z") : NaN;
    posts.push({
      title: title.slice(0, 255), slug,
      excerpt: read(item, excerpt, "encoded").slice(0, 4000),
      content_html: read(item, content, "encoded"),
      featured_image: thumbnail ? names.get(read(thumbnail, wp, "meta_value")) ?? null : null,
      category: categories.find((term): term is Term => term !== null) ?? null,
      tags: [...tags.values()].slice(0, 100),
      published_at: Number.isFinite(date) ? new Date(date).toISOString() : null,
      source_status: status,
      comments_enabled: read(item, wp, "comment_status") === "open"
    });
  }
  if (posts.length > 300 || posts.some((post) => post.content_html.length > 500_000)) {
    throw new Error("Split the export into files of up to 300 posts and 500,000 characters per post.");
  }
  if (images.size > 1000) throw new Error("Split the export into files of up to 1,000 image attachments.");
  return { posts, attachments, images: [...images.values()], skipped, counts };
}
