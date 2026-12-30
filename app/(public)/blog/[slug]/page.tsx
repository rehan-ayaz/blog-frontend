import { ContentSeoScore } from "@/components/public/ContentSeoScore";
import { publicContentMetadata } from "@/lib/public-metadata";
import { ProfileAvatar } from "@/components/ProfileAvatar";
import { ArticleReader } from "@/components/public/ArticleReader";
import { readReaderSettings } from "@/backend/src/article-reader";
import { readSchemaSettings } from "@/backend/src/seo-schema";
import { readingLanguage, splitArticleIntroduction } from "@/lib/article-reader-text";
import { authorProfileImage } from "@/lib/profile-avatar";
import type { Metadata } from "next";
import Image from "next/image";
import { shouldServeMediaDirectly } from "@/lib/database-media-url";
import Link from "next/link";
import { notFound } from "next/navigation";
import { sanitizeRichContent } from "@/lib/sanitize-content";
import { CommentForm } from "@/components/public/InteractiveControls";
import { GoogleAdPlacement, GoogleArticleInlineAds } from "@/components/public/GoogleWebsite";
import { PublicSidebar } from "@/components/public/PublicSidebar";
import { getCategories, getPostBySlug, getPublishedPosts, getPublicSettings } from "@/lib/api";
import { buildPostJsonLd, getPostFaqs, serializeJsonLd } from "@/lib/seo";
import "./article-reader.css";
import { PostFaq } from "@/components/public/PostFaq";
import authorStyles from "./post-author.module.css";
import layout from "./single-post-layout.module.css";
import { StickyPostSidebar } from "./StickyPostSidebar";
import { PostMetadata } from "@/components/public/PostMetadata";

function extractTocAndInjectIds(html: string): {
  html: string;
  toc: Array<{ id: string; text: string; level: number }>;
} {
  const toc: Array<{ id: string; text: string; level: number }> = [];
  const used = new Map<string, number>();

  const updated = html.replace(
    /<h([23])([^>]*)>([\s\S]*?)<\/h\1>/gi,
    (_full, levelStr: string, attrs: string, inner: string) => {
      const plain = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (!plain) return _full;
      const baseSlug =
        plain
          .toLowerCase()
          .replace(/[^a-z0-9\s-]/g, "")
          .trim()
          .replace(/\s+/g, "-")
          .slice(0, 64) || `section-${toc.length + 1}`;
      const count = used.get(baseSlug) ?? 0;
      used.set(baseSlug, count + 1);
      const id = count === 0 ? baseSlug : `${baseSlug}-${count + 1}`;
      toc.push({ id, text: plain, level: Number(levelStr) });

      if (/\bid\s*=/i.test(attrs)) {
        const existingId = attrs.match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1];
        const last = toc[toc.length - 1];
        if (existingId && last) {
          last.id = existingId;
        }
        return `<h${levelStr}${attrs}>${inner}</h${levelStr}>`;
      }
      return `<h${levelStr}${attrs} id="${id}">${inner}</h${levelStr}>`;
    }
  );

  return { html: updated, toc };
}

export async function generateMetadata({
  params
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const data = await getPostBySlug(slug);
  if (!data) return { title: "Article Not Found" };

  const { post } = data;
  const settings = await getPublicSettings();
  return publicContentMetadata(post, "/blog/" + encodeURIComponent(post.slug), { title: post.title },
    readSchemaSettings(settings.schema_config).default_post_schema === "NewsArticle", settings.seo_robots_index !== false, settings.site_title ?? "", settings.schema_config);
}

export default async function BlogSinglePage({
  params
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [data, { items: popular }, categories, siteSettings] = await Promise.all([
    getPostBySlug(slug),
    getPublishedPosts({ limit: 5 }),
    getCategories(),
    getPublicSettings()
  ]);

  if (!data) notFound();
  const { post, comments, tags = [], related = [] } = data;

  const { html: cleanContent, toc } = extractTocAndInjectIds(sanitizeRichContent(post.content_html));
  const reader = readReaderSettings(siteSettings.article_reader);
  const articleLanguage = readingLanguage(`${post.title} ${post.excerpt ?? ""} ${cleanContent.replace(/<[^>]*>/g, " ")}`);
  const afterIntroduction = reader.enabled && reader.position === "after_introduction";
  const separated = afterIntroduction && !post.excerpt?.trim() ? splitArticleIntroduction(cleanContent) : null;
  const player = reader.enabled ? <ArticleReader key={`reader:${post.slug}`} path={`/blog/${post.slug}`}
    title={post.title} excerpt={post.excerpt || ""} settings={reader} /> : null;

  const { publicEntries } = buildPostJsonLd({ ...post, content_html: cleanContent, status: "published" }, readSchemaSettings(siteSettings.schema_config));

  return (
    <section className="main-content mt-3">
      {publicEntries.map((schema, index) => schema ? (
        <script
          key={index}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(schema) }}
        />
      ) : null)}

      <div className="container-xl">
        <nav aria-label="breadcrumb">
          <ol className="breadcrumb">
            <li className="breadcrumb-item"><Link href="/">Home</Link></li>
            {post.category_name && post.category_slug ? (
              <li className="breadcrumb-item">
                <Link href={`/category/${post.category_slug}`}>{post.category_name}</Link>
              </li>
            ) : null}
            <li className="breadcrumb-item active" aria-current="page">{post.seo_options?.breadcrumbTitle || post.title}</li>
          </ol>
        </nav>

        <div className={layout.postLayout}>
          <div className={layout.articleColumn}>
            <article className="post post-single" lang={articleLanguage === "und" ? undefined : articleLanguage}>
              <div className="post-header">
                <h1 className="title mt-0 mb-3">{post.title}</h1>
                <ContentSeoScore kind="post" content={{ ...post, content_html: cleanContent }} globalIndexEnabled={siteSettings.seo_robots_index !== false} siteTitle={siteSettings.site_title ?? ""} />
                <PostMetadata post={post} />
              </div>

              {reader.position === "below_title" && player}
              <div className="featured-image">
                <Image
                  src={post.featured_image} unoptimized={shouldServeMediaDirectly(post.featured_image)}
                  alt={post.featured_image_alt?.trim() || post.title}
                  width={750}
                  height={450}
                  priority
                  sizes="(max-width: 991px) 100vw, 750px"
                  style={{ width: "100%", height: "auto" }}
                />
              </div>

              {post.excerpt ? (
                <div className="contentflow-article-summary padding-30 rounded bordered mb-4">
                  <strong className="contentflow-article-summary__title">Quick Summary</strong>
                  <p className="contentflow-article-summary__text">{post.excerpt}</p>
                </div>
              ) : null}
              {afterIntroduction && post.excerpt?.trim() && player}

              {post.show_toc !== false && toc.length > 1 ? (
                <details key={`toc:${post.slug}`} className={`contentflow-toc padding-30 rounded bordered mb-4 ${layout.toc}`}>
                  <summary className={layout.tocTrigger}>
                    Table of Contents
                  </summary>
                  <div className={layout.tocSlide}>
                    <nav className={layout.tocLinks} aria-label="Table of Contents">
                      <ul className="list-unstyled mt-2 mb-0">
                        {toc.map((item) => (
                          <li key={item.id} style={{ paddingLeft: item.level === 3 ? 16 : 0, marginBottom: 6, fontSize: 14 }}>
                            <a href={`#${item.id}`}>{item.text}</a>
                          </li>
                        ))}
                      </ul>
                    </nav>
                  </div>
                </details>
              ) : null}

              <GoogleAdPlacement position="article_start" />
              {(reader.position === "before_content" || (afterIntroduction && !post.excerpt?.trim() && !separated)) && player}
              {separated && <>
                <div className="post-content clearfix" data-reader-content="" dangerouslySetInnerHTML={{ __html: separated[0] }} />
                {player}
              </>}
              {(!separated || separated[1].trim()) && <div className="post-content clearfix" data-reader-content=""
                dangerouslySetInnerHTML={{ __html: separated ? separated[1] : cleanContent }} />}
              <GoogleArticleInlineAds />

              {tags.length > 0 ? (
                <div className="mt-4 pt-3 border-top d-flex flex-wrap align-items-center gap-2">
                  <span className="text-muted" style={{ fontSize: 13, fontWeight: 600 }}>
                    Tags:
                  </span>
                  {tags.map((t) => (
                    <Link key={t.id} href={`/tag/${t.slug}`} className="tag">
                      #{t.name}
                    </Link>
                  ))}
                </div>
              ) : null}

              <PostFaq key={`faq:${post.slug}`} items={getPostFaqs(post)} />
            </article>

            <GoogleAdPlacement position="article_end" />

            <aside className={authorStyles.card} aria-label="About the author">
              <div className={authorStyles.avatar}>
                <ProfileAvatar photo={post.author_avatar} emailPhoto={authorProfileImage(post.author_id)} size={80} />
              </div>
              <div className={authorStyles.details}>
                <h2 className={authorStyles.name}>
                  <Link href={post.author_id ? `/author/${post.author_id}` : "/about"}>
                    {post.author_name || "ContentFlow Editorial"}
                  </Link>
                </h2>
                <p className={authorStyles.bio}>{post.author_bio || "Editorial writer and strategist at ContentFlow."}</p>
              </div>
            </aside>
          </div>

          <div className={layout.lowerSections}>
            {related.length > 0 ? (
              <>
                <div className="spacer" style={{ height: 50 }} />
                <div className="section-header">
                  <h3 className="section-title">Related Posts</h3>
                  <img src="/images/wave.svg" className="wave" alt="" aria-hidden="true" width={33} height={6} />
                </div>
                <div className="row gy-4">
                  {related.map((item) => (
                    <div key={item.id} className="col-sm-4 d-flex">
                      <div className="post post-grid rounded bordered w-100">
                        <div className="thumb top-rounded">
                          <Link href={`/blog/${item.slug}`}>
                            <div className="inner">
                              <Image
                                src={item.featured_image} unoptimized={shouldServeMediaDirectly(item.featured_image)}
                                alt={item.title}
                                width={300}
                                height={200}
                                loading="lazy"
                                decoding="async"
                                style={{ width: "100%", height: "100%", objectFit: "cover" }}
                              />
                            </div>
                          </Link>
                        </div>
                        <div className="details">
                          <h6 className="post-title mb-2 mt-0">
                            <Link href={`/blog/${item.slug}`}>{item.title}</Link>
                          </h6>
                          <span className="text-muted" style={{ fontSize: 12 }}>
                            {item.published_at
                              ? new Date(item.published_at).toLocaleDateString("en-US", {
                                  month: "short",
                                  day: "numeric",
                                  year: "numeric"
                                })
                              : "Recent"}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            ) : null}

            <div className="spacer" style={{ height: 50 }} />

            <div className="section-header">
              <h3 className="section-title">Comments ({comments.length})</h3>
              <img src="/images/wave.svg" className="wave" alt="" aria-hidden="true" width={33} height={6} />
            </div>

            <div className="comments bordered padding-30 rounded">
              {comments.length === 0 ? (
                <p className="mb-0">No comments yet. Be the first to share your thoughts!</p>
              ) : (
                <ul className="comments">
                  {comments
                    .filter((c) => !c.parent_id)
                    .map((c) => {
                      const replies = comments.filter((r) => r.parent_id === c.id);
                      return (
                        <li key={c.id} className="comment rounded">
                          <div className="thumb">
                            <ProfileAvatar emailPhoto={`/api/avatars/comment/${c.id}`} size={60} />
                          </div>
                          <div className="details">
                            <h4 className="name">{c.author_name}</h4>
                            <span className="date">
                              {new Date(c.created_at).toLocaleDateString("en-US", {
                                month: "short",
                                day: "numeric",
                                year: "numeric"
                              })}
                            </span>
                            <p>{c.content}</p>
                            {replies.length > 0 ? (
                              <ul className="comments mt-3" style={{ paddingLeft: 20 }}>
                                {replies.map((rep) => (
                                  <li key={rep.id} className="comment rounded child">
                                    <div className="thumb">
                                      <ProfileAvatar emailPhoto={`/api/avatars/comment/${rep.id}`} size={48} />
                                    </div>
                                    <div className="details">
                                      <h4 className="name">{rep.author_name}</h4>
                                      <span className="date">
                                        {new Date(rep.created_at).toLocaleDateString("en-US", {
                                          month: "short",
                                          day: "numeric",
                                          year: "numeric"
                                        })}
                                      </span>
                                      <p>{rep.content}</p>
                                    </div>
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                          </div>
                        </li>
                      );
                    })}
                </ul>
              )}
            </div>

            {post.comments_enabled !== false && siteSettings.comments_global_enabled !== false ? (
              <>
                <div className="spacer" style={{ height: 50 }} />

                <div className="section-header">
                  <h3 className="section-title">Leave Comment</h3>
                  <img src="/images/wave.svg" className="wave" alt="" aria-hidden="true" width={33} height={6} />
                </div>
                <div className="comment-form rounded bordered padding-30">
                  <CommentForm postId={post.id} />
                </div>
              </>
            ) : (
              <div className="mt-4 padding-30 rounded bordered">
                <p className="mb-0 text-muted">Comments are disabled for this article.</p>
              </div>
            )}
          </div>

          <div className={layout.sidebarColumn}>
            <StickyPostSidebar>
              <PublicSidebar popularPosts={popular} categories={categories} />
            </StickyPostSidebar>
          </div>
        </div>
      </div>
    </section>
  );
}
