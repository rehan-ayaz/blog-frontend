import { ContentSeoScore } from "@/components/public/ContentSeoScore";
import { siteBrand } from "@/backend/src/seo-title";
import type { Metadata } from "next";
import { publicContentMetadata } from "@/lib/public-metadata";
import Link from "next/link";
import { PageStructuredData, PageContentFaqs } from "@/components/public/PageStructuredData";
import { sanitizeRichContent } from "@/lib/sanitize-content";
import { defaultSocialLinks } from "@/backend/src/site-config";
import { PublicSidebar } from "@/components/public/PublicSidebar";
import { SocialProfiles } from "@/components/public/SocialProfileLink";
import { getCategories, getPageBySlug, getPublicSettings, getPublishedPosts } from "@/lib/api";

export async function generateMetadata(): Promise<Metadata> {
  const [page, settings] = await Promise.all([getPageBySlug("about"), getPublicSettings()]);
  return publicContentMetadata(page ?? {}, "/about", { title: "About", description: "About " + siteBrand(settings.site_title) + " — our editorial team, mission, and publishing standards." }, false, settings.seo_robots_index !== false, settings.site_title ?? "", settings.schema_config);
}

export default async function AboutPage() {
  const [{ items: posts }, categories, page, settings] = await Promise.all([
    getPublishedPosts({ limit: 5 }),
    getCategories(),
    getPageBySlug("about"),
    getPublicSettings()
  ]);

  const socialLinks = (settings.social_links ?? defaultSocialLinks).filter((s) => s.enabled);
  const title = page?.title || "About";
  const featuredImage = page?.featured_image || "/images/other/about.jpg";
  const contentHtml = sanitizeRichContent(
    page?.content_html ||
      "<p>Hello, I’m a content writer who is fascinated by content fashion, celebrity and lifestyle. She helps clients bring the right content to the right people.</p>"
  );

  return (
    <>
      <PageStructuredData page={{ ...page, slug: "about", title, featured_image: featuredImage, meta_description: page?.meta_description || "About " + siteBrand(settings.site_title) + " - our editorial team, mission, and publishing standards." }} config={settings.schema_config} />
      {page && <ContentSeoScore kind="page" content={page} globalIndexEnabled={settings.seo_robots_index !== false} siteTitle={settings.site_title ?? ""} />}
      <section className="page-header">
        <div className="container-xl">
          <div className="text-center">
            <h1 className="mt-0 mb-2">{title}</h1>
            <nav aria-label="breadcrumb">
              <ol className="breadcrumb justify-content-center mb-0">
                <li className="breadcrumb-item"><Link href="/">Home</Link></li>
                {page?.ancestors?.map(ancestor => (
                  <li className="breadcrumb-item" key={ancestor.slug}><Link href={`/${encodeURIComponent(ancestor.slug)}`}>{ancestor.title}</Link></li>
                ))}
                <li className="breadcrumb-item active" aria-current="page">{page?.seo_options?.breadcrumbTitle || title}</li>
              </ol>
            </nav>
          </div>
        </div>
      </section>

      <section className="main-content">
        <div className="container-xl">
          <div className="row gy-4">
            <div className="col-lg-8">
              <div className="page-content bordered rounded padding-30">
                {featuredImage && (
                  <img
                    src={featuredImage}
                    alt={page?.featured_image_alt?.trim() || title}
                    className="rounded mb-4"
                    width={750}
                    height={420}
                    style={{ width: "100%", height: "auto" }}
                  />
                )}
                <div dangerouslySetInnerHTML={{ __html: contentHtml }} />
                <PageContentFaqs page={page} />
                {socialLinks.length > 0 && (
                  <>
                    <hr className="my-4" />
                    <SocialProfiles socials={socialLinks} label="About social profiles" />
                  </>
                )}
              </div>
            </div>
            <div className="col-lg-4">
              <PublicSidebar popularPosts={posts} categories={categories} />
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
