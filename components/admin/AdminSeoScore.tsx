export function AdminSeoScore({ score, unavailable = "SEO score unavailable" }: { score?: number | null; unavailable?: string }) {
  if (score == null || !Number.isFinite(score)) {
    return <span className="cf-seo-score-na" title={unavailable}><span aria-hidden="true">N/A</span><span className="cf-visually-hidden">{unavailable}</span></span>;
  }
  const tone = score > 80 ? "good" : score > 50 ? "warning" : "poor";
  return <span className="cf-seo-score" data-tone={tone} title="CMS on-page SEO checklist"><span>{score}</span><small>/100</small></span>;
}
