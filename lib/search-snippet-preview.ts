import { parseDocument } from "htmlparser2";
import { publishedSeoTitle, siteBrand } from "@/backend/src/seo-title";
import { canonicalUrlInput, resolveSeoTemplate } from "@/backend/src/seo-editor-options";
import { optionalSocialImage } from "@/backend/src/seo-social";
import { resolveSiteFavicon } from "@/backend/src/site-config";

export const searchPreviewDevices = ["desktop", "tablet", "mobile"] as const;
export type SearchPreviewDevice = typeof searchPreviewDevices[number];
export type SearchPreviewKind = "post" | "page" | "homepage" | "blog" | "category" | "tag" | "author" | "form";

export function previewArchiveImagePath(kind?:SearchPreviewKind,slug?:string) {
  if(kind==="homepage"||kind==="blog") return "/api/posts?limit=8";
  if((kind==="category"||kind==="tag")&&slug) return "/api/posts?limit=8&"+kind+"="+encodeURIComponent(slug);
  if(kind==="author"&&slug&&/^\d+$/.test(slug)) return "/api/posts?limit=8&author="+slug;
}
export function selectPreviewArchiveImages(items:{featured_image?:string;is_featured?:boolean}[],preferFeatured=false) {
  const ordered=preferFeatured?[...items.filter(item=>item.is_featured),...items.filter(item=>!item.is_featured)]:items;
  return [...new Set(ordered.map(item=>optionalSocialImage(item.featured_image)).filter((value):value is string=>!!value))].slice(0,3);
}

export type SearchSnippetInput = {
  title: string; metaTitle?: string; metaDescription?: string; slug?: string; excerpt?: string;
  contentHtml?: string; siteTitle?: string; websiteName?: string; defaultSocialImage?: string; favicon?: string; siteUrl: string; path: string;
  canonical?: string; keyword?: string; featuredImage?: string | null; socialImage?: string | null;
  noindex?: boolean; noSnippet?: boolean; maxSnippet?: number | null; hideImage?: boolean;
};

type Node = ReturnType<typeof parseDocument>["children"][number];
const compact = (value?: string) => (value || "").replace(/\s+/gu, " ").trim();

function pageExcerpt(html?: string) {
  if (!html?.trim()) return "";
  const nodes = parseDocument(html).children;
  let text = "";
  function visit(node: Node) {
    if (text.length >= 360) return;
    if (node.type === "text") { text += " " + node.data; return; }
    if ("name" in node && ["script", "style", "noscript", "template", "svg"].includes(node.name)) return;
    if ("attribs" in node && (Object.hasOwn(node.attribs,"hidden") || node.attribs["aria-hidden"] === "true")) return;
    if ("children" in node) for (const child of node.children) visit(child as Node);
  }
  for(const node of nodes) visit(node);
  const value = compact(text);
  const chars = Array.from(value);
  return chars.length > 320 ? chars.slice(0,319).join("").replace(/\s+\S*$/u,"") + "\u2026" : value;
}

function inlinePreviewImage(html?:string) {
  if(!html) return undefined;
  function find(nodes:Node[]):string|undefined {
    for(const node of nodes) {
      if("name" in node && ["script","style","noscript","template","svg"].includes(node.name)) continue;
      if("attribs" in node && (Object.hasOwn(node.attribs,"hidden") || node.attribs["aria-hidden"]==="true")) continue;
      if("name" in node&&node.name==="img"&&"attribs" in node) {
        const image=optionalSocialImage(node.attribs.src);
        if(image)return image;
      }
      if("children" in node){const image=find(node.children as Node[]);if(image)return image;}
    }
  }
  return find(parseDocument(html).children);
}

export function buildSearchSnippet(input: SearchSnippetInput) {
  const context={title: input.title,slug:input.slug||"",excerpt:input.excerpt};
  const rawTitle=resolveSeoTemplate(input.metaTitle,context)||input.title;
  const title=publishedSeoTitle(rawTitle,input.siteTitle);
  const supplied=compact(resolveSeoTemplate(input.metaDescription,context));
  const excerpt=compact(input.excerpt);
  let description=supplied||excerpt||pageExcerpt(input.contentHtml);
  let descriptionSource: "meta" | "excerpt" | "body" | "empty" | "disabled" = supplied?"meta":excerpt?"excerpt":description?"body":"empty";
  if(input.noSnippet || input.maxSnippet===0) {description="";descriptionSource="disabled";}
  else if(typeof input.maxSnippet==="number" && input.maxSnippet>0 && Array.from(description).length>input.maxSnippet) {
    description=Array.from(description).slice(0,input.maxSnippet).join("").trimEnd()+"\u2026";
  }
  const url = new URL(input.path||"/",input.siteUrl);
  const canonical=canonicalUrlInput.safeParse(input.canonical||"");
  const preferred=canonical.success&&canonical.data?new URL(canonical.data,url):url;
  const images=input.hideImage?[]:[...new Set([optionalSocialImage(input.featuredImage),optionalSocialImage(input.socialImage)].filter((value):value is string=>!!value))];
  if(!input.hideImage&&!images.length){const inline=inlinePreviewImage(input.contentHtml);if(inline)images.push(inline);}
  if(!input.hideImage&&!images.length){const fallback=optionalSocialImage(input.defaultSocialImage);if(fallback)images.push(fallback);}
  return {title,description,descriptionSource,query:compact(input.keyword)||compact(rawTitle)||siteBrand(input.siteTitle),
    name:input.websiteName?.trim()||siteBrand(input.siteTitle),url:url.href,canonical:preferred.href!==url.href?preferred.href:undefined,
    favicon:resolveSiteFavicon(input.favicon),images,noindex:!!input.noindex};
}

// Highlight search words as Google commonly does, without interpreting editor HTML.
export function highlightSearchTerms(text:string,query:string) {
  const terms=[...new Set(query.match(/[\p{L}\p{N}]+/gu)||[])].filter(term=>term.length>=2).slice(0,12).sort((a,b)=>b.length-a.length);
  if(!terms.length)return [{text,match:false}];
  const pattern=new RegExp("(" + terms.join("|") + ")","giu");
  return text.split(pattern).map((part,index)=>({text:part,match:index%2===1}));
}
