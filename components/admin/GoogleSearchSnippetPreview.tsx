"use client";

import { useEffect, useMemo, useState } from "react";
import { buildSearchSnippet, highlightSearchTerms, searchPreviewDevices, previewArchiveImagePath, selectPreviewArchiveImages, type SearchPreviewDevice, type SearchPreviewKind, type SearchSnippetInput } from "@/lib/search-snippet-preview";
import { adminFetch } from "@/lib/admin-api";
import styles from "./GoogleSearchSnippetPreview.module.css";

const siteUrl=(process.env.NEXT_PUBLIC_SITE_URL||"http://localhost:3000").replace(/\/$/,"");
const labels:Record<SearchPreviewDevice,string>={desktop:"Desktop",tablet:"Tablet",mobile:"Mobile"};

function DeviceIcon({device}:{device:SearchPreviewDevice}) {
  return <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
    {device==="desktop"?<><rect x="2.5" y="4" width="19" height="13" rx="1.8"/><path d="M12 17v3m-4 0h8"/></>:
      device==="tablet"?<><rect x="4.5" y="2.5" width="15" height="19" rx="2"/><path d="M11 18.5h2"/></>:
        <><rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18.5h2"/></>}
  </svg>;
}

function Favicon({src}:{src?:string}) {
  const [failed,setFailed]=useState(false);
  return <span className={styles.favicon}>
    {src&&!failed?<img src={src} alt="" referrerPolicy="no-referrer" onError={()=>setFailed(true)}/>:
      <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5 5 13 0 18m0-18c-5 5-5 13 0 18"/></svg>}
  </span>;
}

function Thumbnail({images}:{images:string[]}) {
  const [index,setIndex]=useState(0);
  return images[index]?<img className={styles.thumbnail} src={images[index]} alt="Search result thumbnail" referrerPolicy="no-referrer" onError={()=>setIndex(i=>i+1)}/>:null;
}

export function GoogleSearchSnippetPreview(input:Omit<SearchSnippetInput,"siteUrl">&{kind?:SearchPreviewKind; preferredPostId?:number|null}) {
  const [device,setDevice]=useState<SearchPreviewDevice>("desktop");
  const model=useMemo(()=>buildSearchSnippet({...input,siteUrl}),[input.title,input.metaTitle,input.metaDescription,input.slug,input.excerpt,input.contentHtml,input.siteTitle,input.websiteName,input.defaultSocialImage,input.favicon,input.path,input.canonical,input.keyword,input.featuredImage,input.socialImage,input.noindex,input.noSnippet,input.maxSnippet,input.hideImage]);
  const archiveRequest=!input.hideImage&&!model.images.length?previewArchiveImagePath(input.kind,input.slug):undefined;
  const preferredId=input.kind==="homepage"?input.preferredPostId:undefined;
  const archiveKey=archiveRequest+"|"+(preferredId??"");
  const [archiveImages,setArchiveImages]=useState<{key:string;images:string[]}>();
  useEffect(()=>{
    if(!archiveRequest)return;
    const controller=new AbortController();
    type Cover={featured_image?:string;is_featured?:boolean};
    async function load(){
      try {
        let images:string[]=[];
        if(preferredId&&preferredId>0) {
          const result=await adminFetch<{items:Cover[]}>(`/api/posts?limit=1&ids=${preferredId}`,{signal:controller.signal});
          images=selectPreviewArchiveImages(result.items);
        }
        if(!images.length){
          const result=await adminFetch<{items:Cover[]}>(archiveRequest!,{signal:controller.signal});
          images=selectPreviewArchiveImages(result.items,input.kind==="homepage");
        }
        if(!controller.signal.aborted)setArchiveImages({key:archiveKey,images});
      }catch {if(!controller.signal.aborted)setArchiveImages({key:archiveKey,images:[]});}
    }
    const timer=setTimeout(()=>void load(),150);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[archiveRequest,archiveKey,preferredId,input.kind]);
  const images=model.images.length?model.images:archiveRequest&&archiveImages?.key===archiveKey?archiveImages.images:[];
  const [widths,setWidths]=useState<[number,number]>();
  useEffect(()=>{
    const canvas=document.createElement("canvas").getContext("2d");
    if(!canvas)return;
    canvas.font=(device==="desktop"?"20":device==="tablet"?"19":"18")+"px Arial";
    const pixels=Math.ceil(canvas.measureText(model.title).width);
    canvas.font="14px Arial";
    setWidths([pixels,Math.ceil(canvas.measureText(model.description).width)]);
  },[model.title,model.description,device]);
  return <section className={styles.preview} aria-label="Google Search Snippet Preview">
    <div className={styles.header}>
      <div className={styles.heading}>Google Search Snippet Preview</div>
      <div role="group" aria-label="Search preview device" className={styles.devices}>
        {searchPreviewDevices.map(name=><button key={name} type="button" aria-label={labels[name]} title={labels[name]} aria-pressed={device===name} onClick={()=>setDevice(name)}><DeviceIcon device={name}/></button>)}
      </div>
    </div>
    <div className={styles.stage}>
      <div className={styles.resultPage} data-device={device}>
        <div className={styles.searchBar} aria-label={"Simulated search: "+model.query}>
          <span className={styles.query} title={model.query}>{model.query}</span>
          <span className={styles.searchIcons} aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="m7 7 10 10M17 7 7 17"/></svg>
            <i/>
            <svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3"/></svg>
            <svg viewBox="0 0 24 24"><path d="M4 9V6a2 2 0 0 1 2-2h3l1-1h4l1 1h3a2 2 0 0 1 2 2v3M4 15v3a2 2 0 0 0 2 2h3m9 0h2v-2"/><circle cx="12" cy="12" r="4"/></svg>
          </span>
        </div>
        <div className={styles.searchTabs} aria-hidden="true"><span className={styles.wideTab}>AI Mode</span><span className={styles.selectedTab}>All</span><span>Images</span><span>Videos</span><span>News</span><span className={styles.wideTab}>Forums</span><span className={styles.wideTab}>Short videos</span><span className={styles.moreTab}>More <svg width="9" height="6" viewBox="0 0 10 6"><path d="m0 0 5 6 5-6Z" fill="currentColor"/></svg></span><span className={styles.wideTab}>Tools</span></div>
        <div className={styles.result}>
          <div className={styles.siteRow}>
            <Favicon key={model.favicon||"none"} src={model.favicon}/>
            <div className={styles.identity}><div className={styles.siteName}>{model.name}</div><div className={styles.url} title={model.url}>{model.url}</div></div>
            <svg aria-hidden="true" className={styles.moreIcon} width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="12" cy="19" r="1.7"/></svg>
          </div>
          <div className={styles.resultBody}>
            <div className={styles.resultCopy}>
              <div className={styles.resultTitle} title={model.title}>{model.title||"Add an SEO title"}</div>
              {model.description?<p className={styles.description} title={model.description}>{highlightSearchTerms(model.description,model.query).map((part,index)=>part.match?<strong key={index}>{part.text}</strong>:<span key={index}>{part.text}</span>)}</p>:
                <p className={styles.missing}>{model.descriptionSource==="disabled"?"Snippet disabled by robots settings.":"No description or content excerpt available."}</p>}
            </div>
            <Thumbnail key={images.join("|")} images={images}/>
          </div>
        </div>
      </div>
    </div>
    <div className={styles.metrics}>
      <span><b>Title</b> {Array.from(model.title).length} characters{widths?" \u00b7 "+widths[0]+" px":""}</span>
      <span><b>Description</b> {Array.from(model.description).length} characters{widths?" \u00b7 "+widths[1]+" px":""}</span>
      <span className={styles.deviceLabel}>{labels[device]} view</span>
    </div>
    {model.noindex&&<small className={styles.advisory}>Noindex is active. This is an editorial preview, not an indexable search result.</small>}
    {model.canonical&&<small className={styles.note}>Preferred canonical: <span>{model.canonical}</span></small>}
    {model.descriptionSource==="body"&&<small className={styles.note}>Estimated excerpt from the page content; no meta description is saved.</small>}
    <small className={styles.note}>Illustrative search result. Google may rewrite titles, choose a different description or image, or omit the result.</small>
  </section>;
}
