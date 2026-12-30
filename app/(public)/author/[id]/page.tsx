import { ProfileAvatar } from "@/components/ProfileAvatar";
import { authorProfileImage } from "@/lib/profile-avatar";
import type { Metadata } from "next";
import { authorSeoFields, publicMetadata } from "@/lib/public-metadata";
import { ArchivePostImage } from "@/components/public/ArchivePostImage";
import Link from "next/link";
import { BreadcrumbSchema } from "@/components/public/BreadcrumbSchema";
import { buildAuthorProfileJsonLd, serializeJsonLd } from "@/lib/seo";
import { notFound } from "next/navigation";
import { SocialShareButton } from "@/components/public/InteractiveControls";
import { PublicSidebar } from "@/components/public/PublicSidebar";
import { PostMetadata } from "@/components/public/PostMetadata";
import { getAuthorById, getCategories, getPublishedPosts, getPublicSettings } from "@/lib/api";

export async function generateMetadata({
  params
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const [data, settings] = await Promise.all([getAuthorById(Number(id)), getPublicSettings()]);
  if (!data) return { title: "Author Not Found" };
  return publicMetadata({ ...authorSeoFields(data.author), siteTitle: settings.site_title ?? "", schemaConfig: settings.schema_config, globalIndexEnabled:settings.seo_robots_index !== false });
}

export default async function AuthorProfilePage({
  params
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const numericId = Number(id);
  if (!Number.isFinite(numericId) || numericId <= 0) {
    notFound();
  }

  const [data, { items: popular }, categories] = await Promise.all([
    getAuthorById(numericId),
    getPublishedPosts({ limit: 5 }),
    getCategories()
  ]);

  if (!data) {
    notFound();
  }

  const { author, posts } = data;

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(buildAuthorProfileJsonLd(author)) }} />
      <BreadcrumbSchema items={[{ name: "Blog", url: "/blog" }, { name: author.name, url: `/author/${id}` }]} />
      <section className="page-header">
        <div className="container-xl">
          <div className="text-center">
            <h1 className="mt-0 mb-2">{author.name}</h1>
            <nav aria-label="breadcrumb">
              <ol className="breadcrumb justify-content-center mb-0">
                <li className="breadcrumb-item">
                  <Link href="/">Home</Link>
                </li>
                <li className="breadcrumb-item">
                  <Link href="/blog">Blog</Link>
                </li>
                <li className="breadcrumb-item active" aria-current="page">
                  {author.name}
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
              <div className="about-author padding-30 rounded bordered mb-4">
                <div className="thumb">
                  <ProfileAvatar photo={author.avatar_url} emailPhoto={authorProfileImage(author.id)} size={100} />
                </div>
                <div className="details">
                  <h4 className="name mb-1">{author.name}</h4>
                  <p className="text-muted mb-2" style={{ textTransform: "capitalize", fontSize: 13 }}>
                    {author.role.replace(/_/g, " ")} &middot; {posts.length} published {posts.length === 1 ? "post" : "posts"}
                  </p>
                  <p className="mb-0">{author.bio || "Editorial writer and contributor at ContentFlow."}</p>
                </div>
              </div>

              <div className="row gy-4">
                {posts.length === 0 ? (
                  <div className="col-12">
                    <div className="padding-30 rounded bordered">
                      <p className="mb-0">This author has not published any articles yet.</p>
                    </div>
                  </div>
                ) : (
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
                          <PostMetadata post={{ ...post, author_id: author.id, author_name: author.name, author_avatar: author.avatar_url }} />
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
