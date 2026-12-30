import { internalApiOrigin } from "@/lib/server-api-origin";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { cache } from "react";
import { formSeoFields, publicMetadata } from "@/lib/public-metadata";
import { FormRenderer } from "@/components/public/FormRenderer";
import { getPublicSettings } from "@/lib/api";
import type { FormFieldDef, FormSettingsDef, FormStepDef, FormStylingDef } from "@/lib/forms";

export const dynamic = "force-dynamic";

const loadPublicForm = cache(async (slug: string) => {
  const apiBase = internalApiOrigin;
  type Payload = {
    form: {
      name: string;
      slug: string;
      description: string;
      seo_controls?: unknown;
      settings: Partial<FormSettingsDef>;
      styling: Partial<FormStylingDef>;
    };
    steps: FormStepDef[];
    fields: FormFieldDef[];
  };
  const res = await fetch(`${apiBase}/api/forms/${encodeURIComponent(slug)}`, { cache: "no-store", signal: AbortSignal.timeout(12000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Public form temporarily unavailable.");
  return await res.json() as Payload;
});

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const [payload, settings] = await Promise.all([loadPublicForm((await params).slug), getPublicSettings()]);
  return payload ? publicMetadata({ ...formSeoFields(payload.form), siteTitle: settings.site_title ?? "", schemaConfig: settings.schema_config, globalIndexEnabled:settings.seo_robots_index !== false }) : { title: "Form Not Found", robots: { index: false } };
}

export default async function PublicFormPage({ params }: { params: Promise<{ slug: string }> }) {
  const payload = await loadPublicForm((await params).slug);
  if (!payload) notFound();

  return (
    <section className="main-content" style={{ padding: "48px 0" }}>
      <div className="container-xl">
        <FormRenderer
          slug={payload.form.slug}
          name={payload.form.name}
          description={payload.form.description}
          steps={payload.steps}
          fields={payload.fields}
          settings={payload.form.settings}
          styling={payload.form.styling}
        />
      </div>
    </section>
  );
}
