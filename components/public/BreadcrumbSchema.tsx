import { readSchemaSettings } from "@/backend/src/seo-schema";
import { getPublicSettings } from "@/lib/api";
import { buildBreadcrumbJsonLd, serializeJsonLd } from "@/lib/seo";

export async function BreadcrumbSchema({ items }: {
  items: Array<{ name: string; url: string }>;
}) {
  const settings = await getPublicSettings();
  if (!readSchemaSettings(settings.schema_config).enable_breadcrumb) return null;

  const schema = buildBreadcrumbJsonLd([{ name: "Home", url: "/" }, ...items]);
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(schema) }} />;
}
