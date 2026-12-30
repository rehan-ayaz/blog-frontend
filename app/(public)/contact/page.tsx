import { ContentSeoScore } from "@/components/public/ContentSeoScore";
import { siteBrand } from "@/backend/src/seo-title";
import type { Metadata } from "next";
import { publicContentMetadata } from "@/lib/public-metadata";
import Link from "next/link";
import { PageStructuredData, PageContentFaqs } from "@/components/public/PageStructuredData";
import { sanitizeRichContent } from "@/lib/sanitize-content";
import { defaultSiteContact } from "@/backend/src/site-config";
import { FormRenderer } from "@/components/public/FormRenderer";
import { getCurrentContactForm, getPageBySlug, getPublicSettings } from "@/lib/api";

export async function generateMetadata(): Promise<Metadata> {
  const [page, settings] = await Promise.all([getPageBySlug("contact"), getPublicSettings()]);
  return publicContentMetadata(page ?? {}, "/contact", { title: "Contact", description: "Get in touch with the " + siteBrand(settings.site_title) + " editorial team." }, false, settings.seo_robots_index !== false, settings.site_title ?? "", settings.schema_config);
}

export default async function ContactPage() {
  const [settings, page, contactFormPayload] = await Promise.all([
    getPublicSettings(),
    getPageBySlug("contact"),
    getCurrentContactForm()
  ]);
  const contact = settings.site_contact ?? defaultSiteContact;
  const pageHtml = page?.content_html ? sanitizeRichContent(page.content_html) : "";

  return (
    <>
      <PageStructuredData page={{ ...page, slug: "contact", title: page?.title || "Contact", meta_description: page?.meta_description || "Get in touch with the " + siteBrand(settings.site_title) + " editorial team." }} config={settings.schema_config} />
      {page && <ContentSeoScore kind="page" content={page} globalIndexEnabled={settings.seo_robots_index !== false} siteTitle={settings.site_title ?? ""} />}
      <section className="page-header">
        <div className="container-xl">
          <div className="text-center">
            <h1 className="mt-0 mb-2">{page?.title || "Contact"}</h1>
            <nav aria-label="breadcrumb">
              <ol className="breadcrumb justify-content-center mb-0">
                <li className="breadcrumb-item"><Link href="/">Home</Link></li>
                {page?.ancestors?.map(ancestor => (
                  <li className="breadcrumb-item" key={ancestor.slug}><Link href={`/${encodeURIComponent(ancestor.slug)}`}>{ancestor.title}</Link></li>
                ))}
                <li className="breadcrumb-item active" aria-current="page">{page?.seo_options?.breadcrumbTitle || page?.title || "Contact"}</li>
              </ol>
            </nav>
          </div>
        </div>
      </section>

      <section className="main-content">
        <div className="container-xl">
          {(page?.featured_image || pageHtml) && (
            <div className="page-content bordered rounded padding-30 mb-4">
              {page?.featured_image && (
                <img
                  src={page.featured_image}
                  alt={page.featured_image_alt?.trim() || page.title || "Contact"}
                  className="rounded mb-3"
                  width={750}
                  height={320}
                  style={{ width: "100%", maxHeight: 320, objectFit: "cover" }}
                />
              )}
              {pageHtml && <div dangerouslySetInnerHTML={{ __html: pageHtml }} />}
            </div>
          )}
          <PageContentFaqs page={page} />
          <div className="row">
            <div className="col-md-4">
              <div className="contact-item bordered rounded d-flex align-items-center">
                <span className="icon icon-phone" />
                <div className="details">
                  <h3 className="mb-0 mt-0">Phone</h3>
                  <p className="mb-0">{contact.phone}</p>
                </div>
              </div>
              <div className="spacer d-md-none d-lg-none" style={{ height: 30 }} />
            </div>

            <div className="col-md-4">
              <div className="contact-item bordered rounded d-flex align-items-center">
                <span className="icon icon-envelope-open" />
                <div className="details">
                  <h3 className="mb-0 mt-0">E-Mail</h3>
                  <p className="mb-0">{contact.email}</p>
                </div>
              </div>
              <div className="spacer d-md-none d-lg-none" style={{ height: 30 }} />
            </div>

            <div className="col-md-4">
              <div className="contact-item bordered rounded d-flex align-items-center">
                <span className="icon icon-map" />
                <div className="details">
                  <h3 className="mb-0 mt-0">Location</h3>
                  <p className="mb-0">{contact.location}</p>
                </div>
              </div>
            </div>
          </div>

          {contactFormPayload && (
            <>
              <div className="spacer" style={{ height: 50 }} />
              <div className="section-header">
                <h3 className="section-title">{contactFormPayload.form.name || "Send Message"}</h3>
                <img src="/images/wave.svg" className="wave" alt="" aria-hidden="true" width={33} height={6} />
              </div>
              <FormRenderer
                slug={contactFormPayload.form.slug}
                name=""
                description={contactFormPayload.form.description}
                steps={contactFormPayload.steps}
                fields={contactFormPayload.fields}
                settings={contactFormPayload.form.settings}
                styling={contactFormPayload.form.styling}
              />
            </>
          )}
        </div>
      </section>
    </>
  );
}
