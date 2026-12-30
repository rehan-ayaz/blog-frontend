import { analyzeSavedSeo } from "@/backend/src/seo-analysis";

export function ContentSeoScore({ content, kind, globalIndexEnabled, siteTitle }: { content: Parameters<typeof analyzeSavedSeo>[0] & {
  seo_options?: { showScore?: boolean; pillar?: boolean; canonicalUrl?: string };
}; kind: "post" | "page"; globalIndexEnabled?: boolean; siteTitle?: string }) {
  if (content.seo_options?.showScore !== true) return null;
  const { score } = analyzeSavedSeo(content, kind, { globalIndexEnabled, siteTitle });
  return score === null ? null : <p className="small text-muted mb-0">SEO Score {score}/100</p>;
}
