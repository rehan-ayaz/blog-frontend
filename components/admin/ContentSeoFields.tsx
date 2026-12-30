"use client";

import { useState, type ReactNode } from "react";
import { GoogleSearchSnippetPreview } from "./GoogleSearchSnippetPreview";
import { AdminImageUploadField } from "./AdminImageUploadField";
import { AdminSlugField } from "./AdminSlugField";
import { adminFetch } from "@/lib/admin-api";
import { readSecondaryKeywords, hasActiveSeoRedirect, type SeoRedirect } from "@/backend/src/seo-analysis";
import { redirectStatuses, resolveSeoTemplate, seoVariables, type SeoEditorOptions } from "@/backend/src/seo-editor-options";
import { archiveSeoFields, optionalSocialImage } from "@/lib/public-metadata";
import { analyzeListingSeo, type ListingFields } from "@/lib/public-seo-audit";
import { AdminSeoReport, SeoDisclosureSummary } from "./AdminSeoReport";
import { AdminSeoScore } from "./AdminSeoScore";
import { useAdminResource } from "./useAdminResource";
import { readSchemaSettings } from "@/backend/src/seo-schema";
import { twitterShareImage } from "@/backend/src/seo-social";
import { resolveListingSeo, type ListingSeo, type ListingSeoKind } from "@/backend/src/seo-listing";
import { ListingSeoControlsPanel } from "./ListingSeoControlsPanel";
import { useAdminRole } from "./AdminShell";

type Field = [value: string, update: (value: string) => void];
type SeoFields = {
  kind: "post" | "page"; title: string; siteTitle?: string; schemaConfig?: unknown; favicon?: string; globalIndexEnabled?: boolean; slug: Field; effectiveSlug: string; excerpt?: string; contentHtml?: string; image: string;
  metaTitle: Field; description: Field; focus: Field; secondary: Field; robots: Field; canonical: Field;
  ogTitle: Field; ogDescription: Field; ogImage: Field; twitterCard: Field;
  options: SeoEditorOptions; onOptions: (patch: Partial<SeoEditorOptions>) => void;
  schema: ReactNode; draft?: ReactNode; analysis?: ReactNode; limited?: boolean; news?: boolean;
};

const tabs = ["General", "Advanced", "Schema", "Social"] as const;

function TextField({ label, field: [value, onChange], max, rows, inputMode }: {
  label: string; field: Field; max: number; rows?: number; inputMode?: "url";
}) {
  return <label className="cf-field"><span>{label}</span>
    {rows ? <textarea className="cf-input" rows={rows} maxLength={max} value={value} onChange={event => onChange(event.target.value)} /> :
      <input className="cf-input" inputMode={inputMode} maxLength={max} value={value} onChange={event => onChange(event.target.value)} />}
  </label>;
}

function CheckField({ label, value, onChange }: { label: string; value?: boolean; onChange: (value: boolean) => void }) {
  return <label className="cf-check"><input type="checkbox" className="cf-check-input" checked={!!value} onChange={event => onChange(event.target.checked)} />{label}</label>;
}

function SocialPreview({ name, title, description, image }: { name: string; title: string; description: string; image: string }) {
  const url = optionalSocialImage(image);
  return <div className="cf-field">
    <strong>{name} Preview</strong>
    <div className="cf-input" style={{ overflowWrap: "anywhere" }}>
      {url && <img src={url} alt="" style={{ display: "block", maxWidth: "100%", maxHeight: 200, objectFit: "contain" }} />}
      <strong>{title || "Social title"}</strong>
      {description && <p className="mb-0">{description}</p>}
    </div>
  </div>;
}

export function ArchiveSeoPreview({ kind, slug, archive, contentId, onSaved }: {
  kind: Parameters<typeof archiveSeoFields>[0];
  slug: string;
  archive: NonNullable<Parameters<typeof archiveSeoFields>[2]> & { post_count?: number; published_post_count?: number };
  contentId?: number | null; onSaved?: () => void;
}) {
  if (!slug) return null;
  return <ListingSeoPreview key={kind+":"+(contentId??"new")} kind={kind} slug={slug} fields={archiveSeoFields(kind,slug,archive)}
    postCount={archive.published_post_count??archive.post_count} contentId={contentId} onSaved={onSaved} collapsed />;
}

export function ListingSeoPreview({ kind, slug, fields, status, contentId, onSaved, collapsed, postCount, preferredPostId, title = "SEO Preview & Analyzer" }: {
  kind: ListingSeoKind; slug: string; fields: ListingFields; status?: string; title?:string; contentId?:number|null; onSaved?:()=>void; collapsed?:boolean; postCount?:number; preferredPostId?:number|null;
}) {
  const siteSettings = useAdminResource<{ settings: { seo_robots_index?: boolean; robots_txt?: string; site_title?: string; favicon_url?: string; schema_config?: unknown; "listing_seo:homepage:0"?: unknown; "listing_seo:blog:0"?: unknown } }>("/api/settings/public?view=current");
  const redirects=useAdminResource<{items:SeoRedirect[]}>("/api/admin/redirects");
  const role=useAdminRole();
  const [draft,setDraft]=useState<ListingSeo>();
  const identity=readSchemaSettings(siteSettings.data?.settings.schema_config);
  const staticControls=kind==="homepage"?siteSettings.data?.settings["listing_seo:homepage:0"]:kind==="blog"?siteSettings.data?.settings["listing_seo:blog:0"]:undefined;
  const projected={...fields,defaultSocialImage:identity.default_social_image,postCount:postCount??fields.postCount,seoControls:draft??fields.seoControls??staticControls};
  const seo=resolveListingSeo(projected);
  const report=analyzeListingSeo(kind,slug,projected,{status:status||"published",globalIndexEnabled:siteSettings.data?.settings.seo_robots_index!==false,siteTitle:siteSettings.data?.settings.site_title??"",robotsTxt:siteSettings.data ? siteSettings.data.settings.robots_txt??"" : undefined,postCount,redirectConfigured:hasActiveSeoRedirect(redirects.data?.items,fields.path)});
  const canEdit=role==="admin"||role==="editor"&&kind!=="author";
  const body=<div className="cf-form-stack mt-2">
    <GoogleSearchSnippetPreview kind={kind} slug={slug} preferredPostId={preferredPostId} title={seo.title} metaDescription={seo.description} path={fields.path}
      canonical={seo.canonicalUrl} websiteName={identity.website_name} siteTitle={siteSettings.data?.settings.site_title} favicon={siteSettings.data?.settings.favicon_url}
      featuredImage={fields.image} socialImage={seo.ogImage} noindex={siteSettings.data?.settings.seo_robots_index===false||seo.robotsMeta.startsWith("noindex")}/>
    <SocialPreview name="Open Graph" title={seo.ogTitle} description={seo.ogDescription??""} image={seo.ogImage??""}/>
    <SocialPreview name="Twitter/X" title={seo.twitterTitle} description={seo.twitterDescription??""} image={seo.twitterImage??""}/>
    {canEdit&&(contentId==null?<small className="cf-field-hint">Save the new content first to enable Advanced &amp; Social SEO overrides.</small>:
      <ListingSeoControlsPanel key={kind+":"+contentId} kind={kind} contentId={contentId} onDraft={setDraft} onSaved={onSaved}/>)}
    {siteSettings.data ? <AdminSeoReport report={report}/> : <p className="cf-field-hint">{siteSettings.error ?? "Waiting for site SEO settings to calculate score."}</p>}
  </div>;
  return collapsed?<details className="cf-flat-section cf-seo-disclosure"><SeoDisclosureSummary label={title} meta={<AdminSeoScore score={siteSettings.data ? report.score : undefined} unavailable={siteSettings.data ? report.unavailable : "Waiting for site SEO settings."}/>}/>{body}</details>:body;
}

function Research({ phrase, path, onSuggest }: { phrase: string; path: string; onSuggest: (value: string) => void }) {
  const [items, setItems] = useState<{ title: string; slug: string; category_name?: string }[]>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const related = (items ?? []).filter(item => "/blog/" + item.slug !== path);
  async function search() {
    setLoading(true);
    setError("");
    try {
      const result = await adminFetch<{ items: NonNullable<typeof items> }>(`/api/posts?limit=8&search=${encodeURIComponent(phrase)}`);
      setItems(result.items);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Related posts could not be loaded.");
    } finally {
      setLoading(false);
    }
  }
  const suggestions = [...new Set(related.map(item => item.category_name).filter((name): name is string => !!name && name.toLowerCase() !== phrase.toLowerCase()))];
  const intent = /^(?:how|what|why|when|where|who)\b/i.test(phrase) ? "Informational" :
    /\b(?:buy|order|book|coupon)\b/i.test(phrase) ? "Transactional" :
    /\b(?:best|review|compare|vs|versus)\b/i.test(phrase) ? "Commercial investigation" : "Unclear";
  return <div className="cf-field">
    <div className="cf-actions">
      <a className="cf-button cf-button-small" target="_blank" rel="noopener noreferrer" href={`https://trends.google.com/trends/explore?q=${encodeURIComponent(phrase)}`}>Open Google Trends</a>
      <button type="button" className="cf-button cf-button-small" disabled={loading} onClick={() => void search()}>{loading ? "Searching…" : "Find Related Posts"}</button>
    </div>
    <span className="cf-field-hint">Estimated search intent from the phrase wording · {intent}</span>
    {!loading && (items || error) && <>
      <strong>Related Posts and Internal Link Opportunities</strong>
      {error ? <span role="status" className="cf-field-hint">{error}</span> : related.length ?
        <ul className="list-unstyled mb-0">{related.map(item => <li key={item.slug}><a href={`/blog/${encodeURIComponent(item.slug)}`} target="_blank" rel="noopener noreferrer">{item.title}</a></li>)}</ul> :
        <span className="cf-field-hint">No matching published posts for {phrase}.</span>}
      {suggestions.length > 0 && <div className="cf-field"><strong>Keyword ideas from related categories</strong>
        <div className="cf-actions">{suggestions.map(idea => <button key={idea} type="button" className="cf-button cf-button-small" onClick={() => onSuggest(idea)}>{idea}</button>)}</div>
      </div>}
    </>}
  </div>;
}

export function ContentSeoFields(props: SeoFields) {
  const [tab, setTab] = useState<typeof tabs[number]>("General");
  const [variableTarget, setVariableTarget] = useState<"title" | "description">("title");
  const { kind, title, effectiveSlug, excerpt, focus, secondary, options, onOptions, robots, limited, news } = props;
  const path = (kind === "post" ? "/blog/" : "/") + effectiveSlug;
  const context = { title, slug: effectiveSlug, excerpt };
  const resolvedTitle = resolveSeoTemplate(props.metaTitle[0], context) || title;
  const resolvedDescription = resolveSeoTemplate(props.description[0], context) || excerpt || "";
  const facebookTitle = props.ogTitle[0] || resolvedTitle;
  const facebookDescription = props.ogDescription[0] || resolvedDescription;
  const identity=readSchemaSettings(props.schemaConfig);
  const facebookImage = optionalSocialImage(props.ogImage[0]) || optionalSocialImage(props.image) || optionalSocialImage(identity.default_social_image) || "";
  const useFacebook = options.twitterUseFacebook !== false;
  const keywords = readSecondaryKeywords(secondary[0], focus[0]);
  const robotsTokens = robots[0].toLowerCase().split(",").map(value => value.trim());
  const noindex = robotsTokens.includes("noindex") || robotsTokens.includes("none");
  const nofollow = robotsTokens.includes("nofollow") || robotsTokens.includes("none");
  function setRobots(blockIndex: boolean, blockFollow: boolean) {
    const extras = robotsTokens.filter(token => token && !["index", "noindex", "follow", "nofollow", "none", "all"].includes(token));
    robots[1]([blockIndex ? "noindex" : "index", blockFollow ? "nofollow" : "follow", ...extras].join(","));
  }
  function optionField(key: "breadcrumbTitle" | "twitterTitle" | "twitterDescription" | "twitterImage"): Field {
    return [options[key] ?? "", value => onOptions({ [key]: value })];
  }
  function imageField(label: string, field: Field, suffix: string) {
    return limited ? <TextField label={label + " URL"} field={field} max={500} inputMode="url" /> :
      <AdminImageUploadField id={kind + suffix} label={label} value={field[0]} onChange={field[1]} folder="SEO" />;
  }
  function numberOption(key: "maxSnippet" | "maxVideoPreview", label: string) {
    return <label className="cf-field"><span>{label}</span><input type="number" className="cf-input" min={-1} max={2147483647} step={1}
      placeholder="Default" value={options[key] ?? ""} onChange={event => onOptions({ [key]: event.target.value === "" ? null : event.target.valueAsNumber })} /></label>;
  }
  return <>
    <div className="cf-actions" role="group" aria-label="SEO settings sections" style={{ flexWrap: "wrap" }}>
      {tabs.map(name => <button key={name} type="button" aria-pressed={tab === name}
        className={`cf-button cf-button-small ${tab === name ? "cf-button-primary" : ""}`} onClick={() => setTab(name)}>{name}</button>)}
    </div>
    {tab === "General" && <>
      {props.draft}
      <GoogleSearchSnippetPreview title={title} metaTitle={props.metaTitle[0]} metaDescription={props.description[0]}
        slug={effectiveSlug} excerpt={excerpt} contentHtml={props.contentHtml} path={path} canonical={props.canonical[0]}
        websiteName={identity.website_name} defaultSocialImage={identity.default_social_image} siteTitle={props.siteTitle} favicon={props.favicon} keyword={focus[0]} featuredImage={props.image} socialImage={props.ogImage[0]}
        noindex={noindex||props.globalIndexEnabled===false} noSnippet={options.noSnippet||robotsTokens.includes("nosnippet")}
        maxSnippet={options.maxSnippet} hideImage={options.maxImagePreview==="none"||options.noImageIndex||robotsTokens.includes("noimageindex")}/>
      <TextField label="SEO Title" field={props.metaTitle} max={255} />
      <AdminSlugField id={kind + "-seo-slug"} label="Permalink / URL Slug" prefix={kind === "post" ? "/blog/" : "/"} value={props.slug[0]} onChange={props.slug[1]} placeholder={effectiveSlug} />
      <TextField label="Meta Description" field={props.description} max={500} rows={3} />
      <div className="cf-editor-faq-controls">
        <label className="cf-field">Variable destination<select className="cf-input" value={variableTarget} onChange={event => setVariableTarget(event.target.value === "title" ? "title" : "description")}><option value="title">SEO title</option><option value="description">Meta description</option></select></label>
        <label className="cf-field">Insert variable<select className="cf-input" value="" onChange={event => {
          const variable = event.target.value;
          const field = variableTarget === "title" ? props.metaTitle : props.description;
          const next = field[0] + "{{" + variable + "}}";
          if (variable && next.length <= (variableTarget === "title" ? 255 : 500)) field[1](next);
        }}><option value="">Choose a variable</option>{seoVariables.filter(value => value !== "excerpt" || kind === "post").map(value => <option key={value}>{value}</option>)}</select></label>
      </div>
      <TextField label="Primary Focus Keyword" field={focus} max={160} />
      <TextField label="Secondary Focus Keywords (comma-separated)" field={secondary} max={500} />
      {keywords.map((keyword, index) => <div className="cf-editor-faq-controls" key={keyword}>
        <span>{keyword}</span>
        <div className="cf-actions">
          <button type="button" className="cf-button cf-button-small" onClick={() => {
            const next = [focus[0].trim(), ...keywords.filter(value => value !== keyword)].filter(Boolean).join(", ");
            if (next.length <= 500) { focus[1](keyword); secondary[1](next); }
          }}>Make primary</button>
          <button type="button" className="cf-button cf-button-small" disabled={!index} aria-label={`Move ${keyword} up`} onClick={() => {
            const next = [...keywords];
            [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
            if (next.join(", ").length <= 500) secondary[1](next.join(", "));
          }}>Move up</button>
        </div>
      </div>)}
      <CheckField label="Pillar Content" value={options.pillar} onChange={pillar => onOptions({ pillar })} />
      {focus[0].trim() && <Research key={focus[0].trim()} phrase={focus[0].trim()} path={path} onSuggest={idea => {
        const next = readSecondaryKeywords([...keywords, idea].join(", "), focus[0]).join(", ");
        if (next.length <= 500) secondary[1](next);
      }} />}
      {props.analysis}
    </>}
    {tab === "Advanced" && <>
      <label className="cf-field">Robots Meta<select className="cf-input" value={noindex ? "noindex" : "index"} onChange={event => setRobots(event.target.value === "noindex", nofollow)}><option value="index">Index</option><option value="noindex">No Index</option></select></label>
      <CheckField label="No Follow" value={nofollow} onChange={value => setRobots(noindex, value)} />
      <CheckField label="No Archive" value={options.noArchive} onChange={noArchive => onOptions({ noArchive })} />
      <CheckField label="No Image Index" value={options.noImageIndex} onChange={noImageIndex => onOptions({ noImageIndex })} />
      <CheckField label="No Snippet" value={options.noSnippet} onChange={noSnippet => onOptions({ noSnippet })} />
      {!options.noSnippet && numberOption("maxSnippet", "Max Snippet (characters)")}
      {numberOption("maxVideoPreview", "Max Video Preview (seconds)")}
      <label className="cf-field">Max Image Preview<select className="cf-input" value={options.maxImagePreview ?? ""} onChange={event => {
        const value = event.target.value;
        onOptions({ maxImagePreview: value === "none" || value === "standard" || value === "large" ? value : null });
      }}><option value="">Default</option><option value="none">None</option><option value="standard">Standard</option><option value="large">Large</option></select></label>
      {news && <CheckField label="Exclude from Google News" value={options.noNewsIndex} onChange={noNewsIndex => onOptions({ noNewsIndex })} />}
      <TextField label="Canonical URL" field={props.canonical} max={500} inputMode="url" />
      <TextField label="Breadcrumbs Title" field={optionField("breadcrumbTitle")} max={160} />
      {!limited && <>
        <CheckField label="Enable Redirect" value={!!options.redirect} onChange={enabled => onOptions({ redirect: enabled ? { status: 301, destination: "" } : null })} />
        {options.redirect && <>
          <label className="cf-field">Redirection Type<select className="cf-input" value={options.redirect.status} onChange={event => {
            const status = redirectStatuses.find(value => value === Number(event.target.value));
            if (status && options.redirect) onOptions({ redirect: { status, destination: status < 400 ? options.redirect.destination : "" } });
          }}>{redirectStatuses.map(status => <option key={status}>{status}</option>)}</select></label>
          {options.redirect.status < 400 && <TextField label="Destination URL" field={[options.redirect.destination, destination => {
            if (options.redirect) onOptions({ redirect: { ...options.redirect, destination } });
          }]} max={500} inputMode="url" />}
        </>}
      </>}
      <CheckField label="Show SEO Score on Public Page" value={options.showScore} onChange={showScore => onOptions({ showScore })} />
    </>}
    {tab === "Schema" && props.schema}
    {tab === "Social" && <>
      <SocialPreview name="Facebook" title={facebookTitle} description={facebookDescription} image={facebookImage} />
      <TextField label="Facebook Social Title" field={props.ogTitle} max={255} />
      <TextField label="Facebook Description" field={props.ogDescription} max={500} rows={2} />
      {imageField("Facebook Image", props.ogImage, "-og-img")}
      <SocialPreview name="Twitter/X" title={useFacebook ? facebookTitle : options.twitterTitle || resolvedTitle}
        description={useFacebook ? facebookDescription : options.twitterDescription || resolvedDescription}
        image={twitterShareImage({ useFacebook, twitterImage: options.twitterImage, ogImage: facebookImage, featuredImage: props.image }) || ""} />
      <CheckField label="Use Facebook Data for Twitter/X" value={useFacebook} onChange={twitterUseFacebook => onOptions({ twitterUseFacebook })} />
      {!useFacebook && <>
        <TextField label="Twitter/X Social Title" field={optionField("twitterTitle")} max={255} />
        <TextField label="Twitter/X Description" field={optionField("twitterDescription")} max={500} rows={2} />
        {imageField("Twitter/X Image", optionField("twitterImage"), "-twitter-img")}
      </>}
      <label className="cf-field">Twitter/X Card<select className="cf-input" value={props.twitterCard[0]} onChange={event => props.twitterCard[1](event.target.value)}>
        <option value="">Automatic</option><option value="summary">Summary</option><option value="summary_large_image">Summary Large Image</option>
      </select></label>
    </>}
  </>;
}
