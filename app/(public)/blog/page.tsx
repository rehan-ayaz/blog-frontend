import type { Metadata } from "next";
import { publicMetadata } from "@/lib/public-metadata";
import { readHomepageConfig } from "@/backend/src/homepage";
import { blogListingFields } from "@/lib/public-seo-audit";
import { ArchivePostImage } from "@/components/public/ArchivePostImage";
import Link from "next/link";
import { BreadcrumbSchema } from "@/components/public/BreadcrumbSchema";
import { SocialShareButton } from "@/components/public/InteractiveControls";
import { PublicSidebar } from "@/components/public/PublicSidebar";
import { PostMetadata } from "@/components/public/PostMetadata";
import { getCategories, getPublishedPosts, getPublicSettings } from "@/lib/api";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicSettings();
  return publicMetadata({ ...blogListingFields(readHomepageConfig(settings).seo,settings["listing_seo:blog:0"]), siteTitle: settings.site_title ?? "", schemaConfig: settings.schema_config, globalIndexEnabled:settings.seo_robots_index !== false });
}

export default async function BlogListingPage({
  searchParams
}: {
  searchParams: Promise<{ page?: string; category?: string; search?: string }>;
}) {
  const sp = await searchParams;
  const page = Math.min(1000000, Math.max(1, Math.floor(Number(sp.page) || 1)));
  const { blogArchive } = readHomepageConfig(await getPublicSettings());
  const { limit, layout } = blogArchive;
  const useGridLayout = layout === "grid";
  const category = sp.category?.trim() || undefined;
  const search = sp.search?.trim() || undefined;

  const [{ items: posts, total }, { items: popular }, categories] = await Promise.all([
    getPublishedPosts({ page, limit, category, search }),
    getPublishedPosts({ limit: 5 }),
    getCategories()
  ]);

  const totalPages = Math.max(1, Math.ceil(total / limit));
  const buildPageHref = (targetPage: number) => {
    const q = new URLSearchParams();
    if (targetPage > 1) q.set("page", String(targetPage));
    if (category) q.set("category", category);
    if (search) q.set("search", search);
    const qs = q.toString();
    return qs ? `/blog?${qs}` : "/blog";
  };

  return (
    <>
      <BreadcrumbSchema items={[{ name: "Blog", url: "/blog" }]} />
      <section className="page-header">
        <div className="container-xl">
          <div className="text-center">
            <h1 className="mt-0 mb-2">All Articles</h1>
            <nav aria-label="breadcrumb">
              <ol className="breadcrumb justify-content-center mb-0">
                <li className="breadcrumb-item">
                  <Link href="/">Home</Link>
                </li>
                <li className="breadcrumb-item active" aria-current="page">
                  Blog
                </li>
              </ol>
            </nav>
          </div>
        </div>
      </section>

      <section className="main-content">
        <div className="container-xl">
          <div className="row gy-4">
            <div className="col-lg-8">
              {categories.length > 0 ? (
                <div className="d-flex flex-wrap gap-2 mb-4">
                  <Link
                    href="/blog"
                    aria-current={!category ? "page" : undefined}
                    className={`btn btn-sm ${!category ? "btn-default" : "btn-outline-secondary"}`}
                  >
                    All
                  </Link>
                  {categories.map((cat) => (
                    <Link
                      key={cat.id}
                      href={`/blog?category=${encodeURIComponent(cat.slug)}`}
                      aria-current={category === cat.slug ? "page" : undefined}
                      className={`btn btn-sm ${category === cat.slug ? "btn-default" : "btn-outline-secondary"}`}
                    >
                      {cat.name}
                    </Link>
                  ))}
                </div>
              ) : null}

              <div className="row gy-4" data-blog-layout={layout}>
                {posts.length === 0 ? (
                  <div className="col-12">
                    <div className="padding-30 rounded bordered">
                      <p className="mb-0">No published articles matched your filter.</p>
                    </div>
                  </div>
                ) : useGridLayout ? (
                  posts.map((post, index) => (
                    <div key={post.id} className="col-sm-6 d-flex">
                      <div className="post post-grid rounded bordered w-100">
                        <div className="thumb top-rounded">
                          {post.category_name && post.category_slug ? (
                            <Link
                              href={`/category/${post.category_slug}`}
                              className="category-badge position-absolute"
                            >
                              {post.category_name}
                            </Link>
                          ) : null}
                          <Link href={`/blog/${post.slug}`}>
                            <div className="inner">
                              <ArchivePostImage src={post.featured_image} alt={post.title} index={index} />
                            </div>
                          </Link>
                        </div>
                        <div className="details">
                          <PostMetadata post={post} />
                          <h5 className="post-title mb-3 mt-3">
                            <Link href={`/blog/${post.slug}`}>{post.title}</Link>
                          </h5>
                          <p className="excerpt mb-0">{post.excerpt}</p>
                        </div>
                        <div className="post-bottom clearfix d-flex align-items-center">
                          <SocialShareButton slug={post.slug} title={post.title} />
                          <div className="more-button float-end">
                            <Link href={`/blog/${post.slug}`} aria-label={`Read ${post.title}`}>
                              <span className="icon-options" />
                            </Link>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))
                ) : (
                  posts.map((post, index) => (
                    <div key={post.id} className="col-12">
                      <article className="post post-list clearfix rounded bordered padding-30">
                        <div className="thumb rounded">
                          <Link href={`/blog/${post.slug}`}>
                            <div className="inner">
                              <ArchivePostImage src={post.featured_image} alt={post.title} index={index} />
                            </div>
                          </Link>
                        </div>
                        <div className="details">
                          <PostMetadata post={post} className="mb-3" />
                          {post.category_name && post.category_slug ? <Link href={`/category/${post.category_slug}`} className="category-badge">{post.category_name}</Link> : null}
                          <h5 className="post-title mb-3 mt-3"><Link href={`/blog/${post.slug}`}>{post.title}</Link></h5>
                          <p className="excerpt mb-0">{post.excerpt}</p>
                          <div className="post-bottom clearfix d-flex align-items-center">
                            <SocialShareButton slug={post.slug} title={post.title} />
                            <div className="more-button float-end"><Link href={`/blog/${post.slug}`} aria-label={`Read ${post.title}`}><span className="icon-options" /></Link></div>
                          </div>
                        </div>
                      </article>
                    </div>
                  ))
                )}
              </div>

              {totalPages > 1 ? (
                <nav className="mt-5" aria-label="Blog pagination">
                  <ul className="pagination justify-content-center">
                    <li className={`page-item ${page <= 1 ? "disabled" : ""}`}>
                      <Link className="page-link" href={buildPageHref(Math.max(1, page - 1))}>
                        Previous
                      </Link>
                    </li>
                    {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((num) => (
                      <li key={num} className={`page-item ${num === page ? "active" : ""}`}>
                        <Link className="page-link" href={buildPageHref(num)}>
                          {num}
                        </Link>
                      </li>
                    ))}
                    <li className={`page-item ${page >= totalPages ? "disabled" : ""}`}>
                      <Link className="page-link" href={buildPageHref(Math.min(totalPages, page + 1))}>
                        Next
                      </Link>
                    </li>
                  </ul>
                </nav>
              ) : null}
            </div>

            <div className="col-lg-4">
              <PublicSidebar popularPosts={popular} categories={categories} />
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
