import { z } from "zod";
import { canonicalUrlInput, validSeoUrl } from "./seo-editor-options.js";
import { optionalSocialImage, twitterShareImage } from "./seo-social.js";

export const listingSeoKinds = ["homepage","blog","category","tag","author","form"] as const;
export type ListingSeoKind = typeof listingSeoKinds[number];
const image = z.string().trim().max(500).refine(value=>validSeoUrl(value),"Use an HTTP(S) URL or a site-relative path.");
export const listingSeoInput = z.object({
  metaTitle:z.string().trim().max(255).optional(), metaDescription:z.string().trim().max(500).optional(),
  canonicalUrl:canonicalUrlInput.optional(),
  robotsMeta:z.enum(["index,follow","index,nofollow","noindex,follow","noindex,nofollow"]).optional(),
  ogTitle:z.string().trim().max(255).optional(), ogDescription:z.string().trim().max(500).optional(), ogImage:image.optional(),
  twitterUseFacebook:z.boolean().optional(), twitterTitle:z.string().trim().max(255).optional(),
  twitterDescription:z.string().trim().max(500).optional(), twitterImage:image.optional(),
  twitterCard:z.enum(["summary","summary_large_image"]).nullable().optional()
}).strict();
export type ListingSeo = z.infer<typeof listingSeoInput>;
export function readListingSeo(value:unknown):ListingSeo {return listingSeoInput.safeParse(value).data??{}}
export function listingSeoKey(kind:ListingSeoKind,id:number){return "listing_seo:"+kind+":"+id}
export function listingSeoProblem(kind:ListingSeoKind,value:ListingSeo){
  if(kind!=="author"&&kind!=="form"&&(value.metaTitle||value.metaDescription))return "Edit the existing SEO title and description fields instead.";
  if((kind==="homepage"||kind==="blog")&&(value.ogTitle||value.ogDescription||value.ogImage))return "Edit the existing social metadata fields instead.";
}
export function emptyArchive(kind:string, publishedCount?:number) {
  return (kind === "category" || kind === "tag") && publishedCount === 0;
}
export function resolveListingSeo(fields:{defaultSocialImage?:string|null;title:string;description?:string;path:string;socialTitle?:string;socialDescription?:string;image?:string|null;seoControls?:unknown;postCount?:number}){
  const seo=readListingSeo(fields.seoControls);
  const title=seo.metaTitle||fields.title,description=seo.metaDescription||fields.description;
  const ogTitle=seo.ogTitle||fields.socialTitle?.trim()||title,ogDescription=seo.ogDescription||fields.socialDescription?.trim()||description;
  const ogImage=optionalSocialImage(seo.ogImage)||optionalSocialImage(fields.image)||optionalSocialImage(fields.defaultSocialImage);
  const useFacebook=seo.twitterUseFacebook!==false;
  const twitterImage=twitterShareImage({useFacebook,twitterImage:seo.twitterImage,featuredImage:fields.image,ogImage});
  const robotsMeta = seo.robotsMeta || "index,follow";
  const archiveKind = fields.path.split("/")[1] || "";
  return {title,description,canonicalUrl:seo.canonicalUrl||fields.path,robotsMeta:emptyArchive(archiveKind, fields.postCount) ? robotsMeta.replace(/^index,/, "noindex,") : robotsMeta,ogTitle,ogDescription,ogImage,
    twitterUseFacebook:useFacebook,twitterTitle:(useFacebook?ogTitle:seo.twitterTitle)||title,twitterDescription:(useFacebook?ogDescription:seo.twitterDescription)||description,
    twitterImage,twitterCard:seo.twitterCard||(twitterImage?"summary_large_image":"summary") as "summary"|"summary_large_image"};
}
