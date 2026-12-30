import type { Metadata } from "next";
import { TaxonomyPagination } from "@/components/public/TaxonomyPagination";
import { parseTaxonomyPage, taxonomyPageCount, taxonomyPageHref, taxonomyPageSize } from "@/lib/taxonomy-pagination";
import { archiveSeoFields, publicMetadata } from "@/lib/public-metadata";
import { ArchivePostImage } from "@/components/public/ArchivePostImage";
import Link from "next/link";
import { BreadcrumbSchema } from "@/components/public/BreadcrumbSchema";
import { notFound } from "next/navigation";
import { SocialShareButton } from "@/components/public/InteractiveControls";
import { PublicSidebar } from "@/components/public/PublicSidebar";
import { PostMetadata } from "@/components/public/PostMetadata";
import { getCategories, getPublishedPosts, getPublicSettings } from "@/lib/api";

export async function generateMetadata({
  params, searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const page = parseTaxonomyPage((await searchParams).page);
  if (page === null) notFound();
  const [categories, settings] = await Promise.all([getCategories(), getPublicSettings()]);
  const active = categories.find(category => category.slug === slug);
  return publicMetadata({ ...archiveSeoFields("category", slug, active), path: taxonomyPageHref("category", slug, page), siteTitle: settings.site_title ?? "", schemaConfig: settings.schema_config, globalIndexEnabled:settings.seo_robots_index !== false });
}

export default async function CategoryPage({
  params, searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const { slug } = await params;
  const page = parseTaxonomyPage((await searchParams).page);
  if (page === null) notFound();
  const [{ items: posts, total }, { items: popular }, categories] = await Promise.all([
    getPublishedPosts({ category: slug, page, limit: taxonomyPageSize }),
    getPublishedPosts({ limit: 5 }),
    getCategories()
  ]);

  const activeCategory = categories.find((c) => c.slug === slug);
  if (!activeCategory && posts.length === 0) notFound();
  const totalPages = taxonomyPageCount(total);
  if (page > totalPages) notFound();
  const categoryName = activeCategory?.name ?? slug.charAt(0).toUpperCase() + slug.slice(1);

  const parentCategory = categories.find(category => category.id === activeCategory?.parent_id && category.id !== activeCategory?.id);

  return (
    <>
      <BreadcrumbSchema items={[
        ...(parentCategory ? [{ name: parentCategory.name, url: `/category/${encodeURIComponent(parentCategory.slug)}` }] : []),
        { name: categoryName, url: `/category/${encodeURIComponent(slug)}` }
      ]} />
      <section className="page-header">
        <div className="container-xl">
          <div className="text-center">
            <h1 className="mt-0 mb-2">{categoryName}</h1>
            {activeCategory?.description && <p className="mb-2">{activeCategory.description}</p>}
            <nav aria-label="breadcrumb">
              <ol className="breadcrumb justify-content-center mb-0">
                <li className="breadcrumb-item"><Link href="/">Home</Link></li>
                {parentCategory && <li className="breadcrumb-item"><Link href={`/category/${encodeURIComponent(parentCategory.slug)}`}>{parentCategory.name}</Link></li>}
                <li className="breadcrumb-item active" aria-current="page">{categoryName}</li>
              </ol>
            </nav>
          </div>
        </div>
      </section>

      <section className="main-content">
        <div className="container-xl">
          <div className="row gy-4">
            <div className="col-lg-8">
              <div className="row gy-4">
                {posts.length === 0 ? (
                  <div className="col-12">
                    <div className="padding-30 rounded bordered">
                      <p className="mb-0">No published posts found in this category yet.</p>
                    </div>
                  </div>
                ) : (
                  posts.map((post, index) => (
                    <div key={post.id} className="col-sm-6 d-flex">
                      <div className="post post-grid rounded bordered w-100">
                        <div className="thumb top-rounded">
                          <Link href={`/category/${post.category_slug || slug}`} className="category-badge position-absolute">
                            {post.category_name || categoryName}
                          </Link>
                          <Link href={`/blog/${post.slug}`}>
                            <div className="inner">
                                <ArchivePostImage src={post.featured_image} alt={post.title} index={index} />
                            </div>
                          </Link>
                        </div>
                        <div className="details">
                          <PostMetadata post={{ ...post, category_name: post.category_name || categoryName, category_slug: post.category_slug || slug }} />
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
                )}
              </div>
              <TaxonomyPagination kind="category" slug={slug} page={page} totalPages={totalPages} />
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
