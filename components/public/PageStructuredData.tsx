import type { PageItem } from "@/lib/types";
import { buildPageJsonLd, getVisibleFaqs, serializeJsonLd } from "@/lib/seo";
import { readSchemaSettings } from "@/backend/src/seo-schema";

type Content = Pick<PageItem, "title" | "slug"> & Partial<PageItem>;
export function PageStructuredData({ page, config }: { page: Content; config?: unknown }) {
  const schema = buildPageJsonLd(page, readSchemaSettings(config));
  return <>{schema.publicEntries.map((value, i) => (
    <script key={i} type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(value) }} />
  ))}</>;
}

export function PageContentFaqs({ page }: { page?: Content | null }) {
  const faqs = getVisibleFaqs(page?.faqs);
  if (!faqs.length) return null;
  return <section aria-label="Frequently asked questions" className="mt-4">
    <h2>Frequently asked questions</h2>
    {faqs.map(faq => <details key={faq.question} className="mb-3">
      <summary>{faq.question}</summary><p style={{ whiteSpace: "pre-wrap" }}>{faq.answer}</p>
    </details>)}
  </section>;
}
