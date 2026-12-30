import { z } from "zod";

export function validSeoUrl(value: string, relative = true): boolean {
  if (!value) return true;
  if (/[\s\\\u0000-\u001f\u007f]/u.test(value)) return false;
  if (relative && value.startsWith("/") && !value.startsWith("//")) return true;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

const imageUrl = z.string().trim().max(500).refine(value => validSeoUrl(value), "Use an HTTP(S) URL or a site-relative path.");
export const canonicalUrlInput = imageUrl.refine(value => !value.includes("#"), "A canonical URL cannot include a fragment.");
const previewLimit = z.number().int().min(-1).max(2147483647).nullish();
export const redirectStatuses = [301, 302, 307, 410, 451] as const;
const redirectInput = z.object({
  status: z.union([z.literal(301), z.literal(302), z.literal(307), z.literal(410), z.literal(451)]),
  destination: imageUrl,
}).refine(value => value.status >= 400 || !!value.destination, { path: ["destination"], message: "A redirect needs a destination." });

const entityText = z.string().trim().min(1).max(160);
const entityBase = { name: entityText, description: z.string().trim().min(1).max(500) };
export const additionalSchemaInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("Service"), ...entityBase, provider: entityText }),
  z.object({ type: z.literal("Product"), ...entityBase, image: imageUrl.refine(Boolean), brand: entityText }),
]);
export type AdditionalSchema = z.infer<typeof additionalSchemaInput>;

export const seoEditorOptionsInput = z.object({
  pillar: z.boolean().optional(),
  canonicalUrl: canonicalUrlInput.optional(),
  breadcrumbTitle: z.string().trim().max(160).optional(),
  noArchive: z.boolean().optional(),
  noImageIndex: z.boolean().optional(),
  noSnippet: z.boolean().optional(),
  maxSnippet: previewLimit,
  maxVideoPreview: previewLimit,
  maxImagePreview: z.enum(["none", "standard", "large"]).nullish(),
  noNewsIndex: z.boolean().optional(),
  showScore: z.boolean().optional(),
  redirect: redirectInput.nullable().optional(),
  twitterUseFacebook: z.boolean().optional(),
  twitterTitle: z.string().trim().max(255).optional(),
  twitterDescription: z.string().trim().max(500).optional(),
  twitterImage: imageUrl.optional(),
  twitterCard: z.enum(["summary", "summary_large_image"]).nullish(),
  schemas: z.array(additionalSchemaInput).max(2).optional(),
  primarySchema: z.enum(["Service", "Product"]).nullable().optional(),
}).superRefine((options, context) => {
  if (options.schemas && new Set(options.schemas.map(schema => schema.type)).size < options.schemas.length) {
    context.addIssue({ code: "custom", path: ["schemas"], message: "Add each schema type once." });
  }
  if (options.primarySchema && !options.schemas?.some(schema => schema.type === options.primarySchema)) {
    context.addIssue({ code: "custom", path: ["primarySchema"], message: "Select a schema present on this page." });
  }
});

export type SeoEditorOptions = z.infer<typeof seoEditorOptionsInput>;

export function seoRedirectProblem(redirect: SeoEditorOptions["redirect"], sourcePath: string, siteOrigin: string) {
  if (!redirect || redirect.status >= 400) return;
  const source = new URL(sourcePath, siteOrigin);
  const destination = new URL(redirect.destination, siteOrigin);
  if (destination.origin !== source.origin) return;
  const path = (url: URL) => url.pathname.replace(/\/$/, "");
  if (path(destination) === path(source)) return "A redirect cannot point to its own URL.";
  if (/^\/(?:admin|api|_next)(?:\/|$)/i.test(path(destination))) return "Choose a public redirect destination.";
}

export function readSeoEditorOptions(raw: unknown): SeoEditorOptions {
  return seoEditorOptionsInput.safeParse(raw).data ?? {};
}

export const seoVariables = ["title", "slug", "excerpt"] as const;
export function resolveSeoTemplate(value: string | null | undefined, fields: { title: string; slug: string; excerpt?: string | null }): string {
  return (value || "").replace(/\{\{(title|slug|excerpt)\}\}/g, (_, key: typeof seoVariables[number]) => fields[key] ?? "").trim();
}
