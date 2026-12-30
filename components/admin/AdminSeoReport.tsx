"use client";

import { useState, type ReactNode } from "react";
import { readPublishedSeo, seoCategories, type SeoAnalysisResult, type SeoCheckItem, type SeoObservation } from "@/backend/src/seo-analysis";
import { AdminSeoScore } from "./AdminSeoScore";
import { adminFetch } from "@/lib/admin-api";
import { useAdminRole } from "./AdminShell";

const labels = { pass: "Pass", warn: "Warning", fail: "Fail", partial: "Partial", na: "N/A", info: "Info" } as const;
const groups = [
  ["technical", "Technical SEO Health"],
  ["social", "Social SEO"],
] as const;

async function readHtml(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let html = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return html + decoder.decode();
      size += value.byteLength;
      if (size > 3_000_000) {
        await reader.cancel();
        throw new Error("The published response is too large to inspect.");
      }
      html += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

/** Two-cell summary: all label/metrics stay together; the native disclosure
 * arrow gets its own fixed cell regardless of panel width. */
export function SeoDisclosureSummary({ label, meta }: { label: ReactNode; meta?: ReactNode }) {
  return <summary className="cf-seo-summary"><span className="cf-seo-summary-main"><strong>{label}</strong>
    {meta != null && <span className="cf-seo-summary-meta">{meta}</span>}
  </span></summary>;
}

function Check({ check }: { check: SeoCheckItem }) {
  return <li className="cf-field">
    <div className="cf-seo-inline">
      <span className="cf-badge" data-status={check.status === "partial" ? "warn" : check.status}>{labels[check.status]}</span>
      <strong>{check.label}</strong>
      {check.fraction !== undefined && <span className="cf-field-hint">{Math.round(check.fraction * 100)}% earned</span>}
      {!!check.weight && check.status !== "na" && <span className="cf-field-hint">Weight {check.weight}</span>}
    </div>
    <span className="cf-field-hint">{check.detail}</span>
    {check.suggestion && <span className="cf-field-hint">{check.suggestion}</span>}
  </li>;
}

type ReportProps = {
  report: SeoAnalysisResult;
  publishedPath?: string;
  observe?: (observation: SeoObservation) => SeoAnalysisResult;
  editor?: boolean;
};

export function AdminSeoReport(props: ReportProps) {
  return <SeoReportBody key={props.publishedPath ?? "editing"} {...props} />;
}

function SeoReportBody({ report, publishedPath, observe }: ReportProps) {
  const [snapshot, setSnapshot] = useState<SeoObservation>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const result = snapshot && observe ? observe(snapshot) : report;
  const issues = result.checks.filter(c => c.status === "warn" || c.status === "fail" || c.status === "partial");
  const role = useAdminRole();
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState("");
  const [imageResults, setImageResults] = useState<Array<{ url:string; status:string; detail:string; width?:number; height?:number; localOnly?:boolean }>>([]);
  const imageTargets = result.socialImages ?? [];
  async function inspectImages() {
    setImageBusy(true); setImageError(""); setImageResults([]);
    try {
      const urls = [...new Set(imageTargets.map(image => image.url))];
      const res = await adminFetch<{ results: typeof imageResults }>("/api/admin/seo/social-image-check", { method:"POST", body:JSON.stringify({ urls }) });
      setImageResults(res.results);
    } catch(error) { setImageError(error instanceof Error ? error.message : "Image check could not finish."); }
    finally { setImageBusy(false); }
  }

  async function inspect() {
    if (!publishedPath || !observe || !/^\/(?:(?:blog|category|tag|forms)\/[a-z0-9][a-z0-9-]*|author\/[1-9][0-9]*|[a-z0-9][a-z0-9-]*)?$/i.test(publishedPath) || /^\/(?:admin|api)(?:\/|$)/i.test(publishedPath)) return;
    setBusy(true);
    setError("");
    setSnapshot(undefined);
    try {
      const res = await fetch(publishedPath, {
        credentials: "omit", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(12000)
      });
      if (res.type === "opaqueredirect" || res.status >= 300 && res.status < 400) throw new Error("This URL redirects. The inspector does not follow redirects.");
      if (!res.ok) throw new Error("The published URL returned HTTP " + res.status + ".");
      if (!res.headers.get("content-type")?.includes("text/html")) throw new Error("The published URL did not return HTML.");
      const html = await readHtml(res);
      setSnapshot(readPublishedSeo(html, new URL(publishedPath, window.location.origin).href, res.headers.get("X-Robots-Tag")));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not inspect this public response.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="cf-form-stack cf-seo-report">
    <p className="cf-field-hint mb-0">
      <strong>{snapshot && observe ? "Published SEO Score " : "SEO Score "}</strong><AdminSeoScore score={result.score} unavailable={result.unavailable} />
      {" · "}{result.unavailable ?? `${Number(result.earned.toFixed(2))}/${result.applicableWeight} weighted SEO points.`}
    </p>
    <p className="cf-field-hint mb-0"><strong>{result.profile}</strong> profile. Weighted applicable content checks only; technical and social checks are separate diagnostics, not Google ranking scores.</p>
    {result.contentQualityScore !== null && <p className="cf-field-hint mb-0">
      <strong>Content Quality Score </strong>{result.contentQualityScore}/100 for pillar coverage
    </p>}
    {publishedPath && observe && <div className="cf-field">
      <div className="cf-seo-inline">
        <button type="button" className="cf-button cf-button-small" disabled={busy} onClick={() => void inspect()}>
          {busy ? "Inspecting…" : "Inspect published URL"}
        </button>
        {snapshot && <span role="status">HTML and HTTP headers checked</span>}
      </div>
      <span className="cf-field-hint">Looks at the saved public page from this site only. It is a normal public page request and may count as a visit.</span>
      {error && <span role="alert" className="cf-field-hint">{error}</span>}
    </div>}
    {(role === "admin" || role === "editor") && imageTargets.length > 0 && <div className="cf-field">
      <button type="button" className="cf-button cf-button-small" disabled={imageBusy} onClick={() => void inspectImages()}>{imageBusy ? "Checking images…" : "Check social image access & size"}</button>
      <span className="cf-field-hint">On-demand anonymous, bounded image check. Local images are not externally crawlable; social platform access cannot be guaranteed.</span>
      {imageError && <span role="alert" className="cf-field-hint">{imageError}</span>}
      {imageTargets.map(target => {
        const checked=imageResults.find(item=>item.url===target.url);
        if(!checked)return null;
        const w=checked.width, h=checked.height;
        const small=!!w&&!!h&&(target.platform==="Open Graph"?w<600||h<315:target.card==="summary_large_image"?w<300||h<157:w<144||h<144);
        return <span key={target.platform} className="cf-field-hint"><strong>{target.platform}:</strong> {small?"Warning: Small for the selected card. ":checked.status==="ok"?"Pass: ":"Warning: "}{w&&h?`${w} × ${h}px. `:""}{checked.detail}</span>;
      })}
    </div>}
    {[...seoCategories.map(category => [category, category] as const), ...groups].map(([id, label]) => {
      const list = result.checks.filter(c => c.category === id || c.group === id);
      if (!list.length) return null;
      const errors = list.filter(c => c.status === "fail").length;
      const warnings = list.filter(c => c.status === "warn").length;
      const partials = list.filter(c => c.status === "partial").length;
      return <details key={id} className="cf-flat-section cf-seo-disclosure">
        <SeoDisclosureSummary label={label} meta={<span className="cf-field-hint">{errors} {errors === 1 ? "error" : "errors"} · {warnings} {warnings === 1 ? "warning" : "warnings"}{partials > 0 && ` · ${partials} partial`}</span>}/>
        <ul className="cf-form-stack list-unstyled mt-2 mb-0">
          {list.map(check => <Check key={check.id} check={check} />)}
        </ul>
      </details>;
    })}
    {result.secondaryKeywordChecks.length > 0 && <details className="cf-flat-section cf-seo-disclosure">
      <SeoDisclosureSummary label="Secondary Keyword Analysis"/>
      <ul className="list-unstyled mt-2 mb-0">
        {result.secondaryKeywordChecks.map(check => <li key={check.keyword}>
          <strong>{check.keyword}</strong>
          <p className="cf-field-hint">{[
            ["Title", check.title], ["Description", check.description], ["Body", check.content], ["Heading", check.heading]
          ].map(([label, found]) => `${label} ${found ? "found" : "no exact match"}`).join(" · ")}</p>
        </li>)}
      </ul>
    </details>}
    <details className="cf-flat-section cf-seo-disclosure">
      <SeoDisclosureSummary label="SEO Issues & Improvement Suggestions" meta={<span className="cf-field-hint">{issues.length} {issues.length === 1 ? "issue" : "issues"}</span>}/>
      {issues.length ? <ul className="cf-form-stack list-unstyled mt-2 mb-0">
        {[...issues].sort((a, b) => Number(b.status === "fail") - Number(a.status === "fail") || b.weight - a.weight).map(check => <Check key={check.id} check={check} />)}
      </ul> : <p className="cf-field-hint">No actionable warnings or failures among the checks with available data.</p>}
    </details>
  </div>;
}
