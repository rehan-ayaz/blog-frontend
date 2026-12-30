"use client";
import { useEffect, useState } from "react";
import { AdminImageUploadField } from "./AdminImageUploadField";
import { adminFetch } from "@/lib/admin-api";
import { listingSeoInput, listingSeoProblem, readListingSeo, type ListingSeo, type ListingSeoKind } from "@/backend/src/seo-listing";

export function ListingSeoControlsPanel({kind,contentId,onDraft,onSaved}:{
  kind:ListingSeoKind;contentId:number;onDraft:(value:ListingSeo)=>void;onSaved?:()=>void;
}) {
  const [draft,setDraft]=useState<ListingSeo>({});
  const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[loaded,setLoaded]=useState(false),[retry,setRetry]=useState(0);
  const [message,setMessage]=useState(""),[error,setError]=useState("");
  const endpoint=`/api/admin/seo/listing/${kind}/${contentId}`;
  useEffect(()=>{
    let alive=true;setLoading(true);setLoaded(false);setError("");setMessage("");
    void adminFetch<{controls:ListingSeo}>(endpoint).then(result=>{
      if(!alive)return;const next=readListingSeo(result.controls);setDraft(next);setLoaded(true);onDraft(next);
    }).catch(e=>{if(alive)setError(e instanceof Error?e.message:"Could not load SEO controls.");}).finally(()=>{if(alive)setLoading(false)});
    return()=>{alive=false};
  },[endpoint,onDraft,retry]);
  function change<K extends keyof ListingSeo>(key:K,value:ListingSeo[K]){
    const next={...draft,[key]:value};setDraft(next);onDraft(next);setMessage("");
  }
  async function save(){
    const parsed=listingSeoInput.safeParse(draft);
    const problem=parsed.success?listingSeoProblem(kind,parsed.data):parsed.error.issues[0]?.message;
    if(!parsed.success||problem){setError(problem||"Invalid SEO settings.");return}
    setSaving(true);setMessage("");setError("");
    try{const result=await adminFetch<{controls:ListingSeo}>(endpoint,{method:"PUT",body:JSON.stringify(parsed.data)});const next=readListingSeo(result.controls);setDraft(next);onDraft(next);setMessage("SEO controls saved.");onSaved?.();}
    catch(e){setError(e instanceof Error?e.message:"Could not save SEO controls.")}
    finally{setSaving(false)}
  }
  function text(label:string,key:"metaTitle"|"metaDescription"|"canonicalUrl"|"ogTitle"|"ogDescription"|"twitterTitle"|"twitterDescription",max:number){
    return <label className="cf-field"><span>{label}</span><input className="cf-input" value={draft[key]??""} maxLength={max} onChange={e=>change(key,e.target.value)} placeholder="Automatic fallback" /></label>;
  }
  const staticListing=kind==="homepage"||kind==="blog";
  return <details className="cf-flat-section"><summary><strong>Advanced &amp; Social SEO Controls</strong></summary>
    <div className="cf-form-stack mt-2">
      <small className="cf-field-hint">Optional overrides; leave blank for generated metadata. Save these controls separately from the content editor. Listing schema stays automatic, and article keywords do not apply to generated listings.</small>
      {error&&<span role="alert" className="cf-field-hint">{error}</span>}
      {loading?<span className="cf-field-hint">Loading SEO controls.</span>:!loaded?<button type="button" className="cf-button cf-button-small" onClick={()=>setRetry(n=>n+1)}>Retry SEO loading</button>:<fieldset className="cf-editor-fields cf-form-stack" disabled={saving}>
        {(kind==="author"||kind==="form")&&<>{text("SEO title override","metaTitle",255)}{text("Meta description override","metaDescription",500)}</>}
        {text("Canonical URL","canonicalUrl",500)}
        <label className="cf-field">Robots meta<select className="cf-input" value={draft.robotsMeta??"index,follow"} onChange={e=>change("robotsMeta",e.target.value as ListingSeo["robotsMeta"])}>
          <option value="index,follow">Index, follow</option><option value="noindex,follow">Noindex, follow</option><option value="index,nofollow">Index, nofollow</option><option value="noindex,nofollow">Noindex, nofollow</option>
        </select></label>
        {!staticListing&&<>{text("Open Graph title","ogTitle",255)}{text("Open Graph description","ogDescription",500)}
          <AdminImageUploadField id={kind+"-listing-og-"+contentId} label="Open Graph image" folder="SEO" value={draft.ogImage??""} onChange={v=>change("ogImage",v)} />
        </>}
        <label className="cf-check"><input type="checkbox" className="cf-check-input" checked={draft.twitterUseFacebook!==false} onChange={e=>change("twitterUseFacebook",e.target.checked)} /> Use Open Graph data for Twitter/X</label>
        {draft.twitterUseFacebook===false&&<>{text("Twitter/X title","twitterTitle",255)}{text("Twitter/X description","twitterDescription",500)}
          <AdminImageUploadField id={kind+"-listing-x-"+contentId} label="Twitter/X image" folder="SEO" value={draft.twitterImage??""} onChange={v=>change("twitterImage",v)} />
        </>}
        <label className="cf-field">Twitter/X card<select className="cf-input" value={draft.twitterCard??""} onChange={e=>change("twitterCard",(e.target.value||null) as ListingSeo["twitterCard"])}>
          <option value="">Automatic</option><option value="summary">Summary</option><option value="summary_large_image">Summary Large Image</option>
        </select></label>
        <button type="button" className="cf-button cf-button-primary cf-button-small" onClick={()=>void save()} disabled={saving}>{saving?"Saving…":"Save SEO Controls"}</button>
        {message&&<span role="status" className="cf-field-hint">{message}</span>}
      </fieldset>}
    </div>
  </details>;
}
