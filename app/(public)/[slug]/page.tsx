import { ContentSeoScore } from "@/components/public/ContentSeoScore";
import type { Metadata } from "next";
import { publicContentMetadata } from "@/lib/public-metadata";
import Link from "next/link";
import { PageStructuredData, PageContentFaqs } from "@/components/public/PageStructuredData";
import { notFound } from "next/navigation";
import { sanitizeRichContent } from "@/lib/sanitize-content";
import { PublicSidebar } from "@/components/public/PublicSidebar";
import { GooglePrivacyChoices } from "@/components/public/GoogleWebsite";
import { getCategories, getPageBySlug, getPublishedPosts, getPublicSettings } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const page = await getPageBySlug(slug);
  if (!page || (page.status && page.status !== "published")) return {};
  const settings = await getPublicSettings();
  return publicContentMetadata(page, "/" + encodeURIComponent(page.slug), { title: page.title }, false, settings.seo_robots_index !== false, settings.site_title ?? "", settings.schema_config);
}

export default async function DynamicCmsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [page, { items: posts }, categories, settings] = await Promise.all([
    getPageBySlug(slug),
    getPublishedPosts({ limit: 5 }),
    getCategories(),
    getPublicSettings(),
  ]);

  if (!page || (page.status && page.status !== "published")) {
    notFound();
  }

  const contentHtml = sanitizeRichContent(page.content_html || "");
  const template = page.template || "default";
  const showSidebar = template === "default";
  const showHeader = template !== "landing";

  return (
    <>
      <PageStructuredData page={page} config={settings.schema_config} />
      {page && <ContentSeoScore kind="page" content={page} globalIndexEnabled={settings.seo_robots_index !== false} siteTitle={settings.site_title ?? ""} />}
      {showHeader ? (
        <section className="page-header">
          <div className="container-xl">
            <div className="text-center">
              <h1 className="mt-0 mb-2">{page.title}</h1>
              <nav aria-label="breadcrumb">
                <ol className="breadcrumb justify-content-center mb-0">
                  <li className="breadcrumb-item"><Link href="/">Home</Link></li>
                  {page?.ancestors?.map(ancestor => (
                    <li className="breadcrumb-item" key={ancestor.slug}><Link href={`/${encodeURIComponent(ancestor.slug)}`}>{ancestor.title}</Link></li>
                  ))}
                  <li className="breadcrumb-item active" aria-current="page">{page?.seo_options?.breadcrumbTitle || page.title}</li>
                </ol>
              </nav>
            </div>
          </div>
        </section>
      ) : null}

      <section className="main-content">
        <div className="container-xl">
          <div className="row gy-4">
            <div className={showSidebar ? "col-lg-8" : "col-12"}>
              <div className="page-content bordered rounded padding-30">
                {page.featured_image && (
                  <img
                    src={page.featured_image}
                    alt={page.featured_image_alt?.trim() || page.title}
                    className="rounded mb-4"
                    width={750}
                    height={420}
                    style={{ width: "100%", height: "auto" }}
                  />
                )}
                <div dangerouslySetInnerHTML={{ __html: contentHtml }} />
                <PageContentFaqs page={page} />
                {slug === "privacy-policy" && <GooglePrivacyChoices />}
              </div>
            </div>

            {showSidebar ? (
              <div className="col-lg-4">
                <PublicSidebar popularPosts={posts} categories={categories} />
              </div>
            ) : null}
          </div>
        </div>
      </section>
    </>
  );
}
