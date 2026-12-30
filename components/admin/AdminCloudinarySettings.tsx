"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { adminFetch } from "@/lib/admin-api";
import { AdminFeedback, AdminPanelHeader, type AdminMessage } from "./AdminPage";
import { AdminOutlineIcon } from "./AdminIcons";
import { cloudinaryConnectionStatus } from "@/lib/cloudinary-connection-status";
import styles from "./AdminCloudinarySettings.module.css";
type Settings={configured:boolean;cloudName:string;enabled:boolean;testedAt:string|null;updatedAt:string|null};
type Job={id:string;cloud_name:string;created_at:string;total:number;counts:{pending:number;processing:number;succeeded:number;failed:number;skipped:number};items:Array<{media_id:number;name:string;state:string;attempts:number;error:string|null;backed_up:boolean}>};
const endpoint="/api/admin/settings/cloudinary";
const call=(url:string,method:string,body:unknown)=>adminFetch(url,{method,body:JSON.stringify(body)});
const errorText=(error:unknown)=>error instanceof Error?error.message:"Cloudinary operation failed.";
export function AdminCloudinarySettings(){
  const [saved,setSaved]=useState<Settings|null>(null);
  const [cloudName,setCloudName]=useState("");
  const [apiKey,setApiKey]=useState("");
  const [apiSecret,setApiSecret]=useState("");
  const [enabled,setEnabled]=useState(false);
  const [tested,setTested]=useState(false);
  const [connectionFailed,setConnectionFailed]=useState(false);
  const [job,setJob]=useState<Job|null>(null);
  const [action,setAction]=useState<"load"|"test"|"save"|"migration"|undefined>("load");
  const [message,setMessage]=useState<AdminMessage>();
  const paused=useRef(false), mounted=useRef(true);
  useEffect(()=>{
    mounted.current=true;
    void (async()=>{
      let settingsLoaded=false;
      try{
        const {settings}=await adminFetch<{settings:Settings}>(endpoint);
        if(!mounted.current)return;
        settingsLoaded=true;setSaved(settings);setCloudName(settings.cloudName);setEnabled(settings.enabled);
        const data=await adminFetch<{job:Job|null}>(endpoint+"/migration");
        if(mounted.current)setJob(data.job);
      }catch(error){if(mounted.current){if(!settingsLoaded)setConnectionFailed(true);setMessage({text:errorText(error),error:true});}}
      finally{if(mounted.current)setAction(undefined);}
    })();
    return()=>{mounted.current=false;paused.current=true;};
  },[]);
  const payload=()=>({cloudName:cloudName.trim(),apiKey:apiKey.trim(),apiSecret:apiSecret.trim(),enabled});
  const dirty=cloudName!==(saved?.cloudName??"")||!!apiKey||!!apiSecret||enabled!==(saved?.enabled??false);
  const change=()=>{setTested(false);setConnectionFailed(false);setMessage(undefined);};
  async function test(){
    setAction("test");setTested(false);setConnectionFailed(false);setMessage(undefined);
    try{await call(endpoint+"/test","POST",payload());setTested(true);setMessage({text:"Connection verified. Save Settings to apply."});}
    catch(error){setConnectionFailed(true);setMessage({text:errorText(error),error:true});}finally{setAction(undefined);}
  }
  async function save(event:FormEvent){
    event.preventDefault();setAction("save");setTested(false);setConnectionFailed(false);setMessage(undefined);
    try{const {settings}=await adminFetch<{settings:Settings}>(endpoint,{method:"PUT",body:JSON.stringify(payload())});
      setSaved(settings);setCloudName(settings.cloudName);setEnabled(settings.enabled);setApiKey("");setApiSecret("");setTested(false);
      setMessage({text:settings.enabled?"Cloudinary settings saved. New verified image uploads will use Cloudinary.":"Cloudinary disabled for delivery and new uploads. Original files remain available."});
    }catch(error){setConnectionFailed(true);setMessage({text:errorText(error),error:true});}finally{setAction(undefined);}
  }
  async function migrate(mode:"start"|"continue"|"retry"){
    if(!window.confirm("Upload registered and locally referenced existing images to the configured Cloudinary account? Original files and references will be backed up and retained. This does not delete media."))return;
    setAction("migration");setMessage(undefined);paused.current=false;
    try{
      let current=job;
      if(mode==="start")current=(await adminFetch<{job:Job|null}>(endpoint+"/migration/start",{method:"POST",body:JSON.stringify({confirmed:true})})).job;
      else if(mode==="retry"&&current)current=(await adminFetch<{job:Job|null}>(endpoint+"/migration/"+current.id+"/retry",{method:"POST",body:JSON.stringify({confirmed:true})})).job;
      if(mounted.current)setJob(current);
      // The user explicitly started this run. Leaving the page pauses after the current image.
      while(current && (current.counts.pending>0||current.counts.processing>0) && !paused.current && mounted.current){
        const next:{job:Job|null}=await adminFetch<{job:Job|null}>(endpoint+"/migration/"+current.id+"/step",{method:"POST",body:JSON.stringify({confirmed:true})});
        current=next.job;if(mounted.current)setJob(current);
        if(current&&(current.counts.pending>0||current.counts.processing>0))await new Promise(resolve=>setTimeout(resolve,1250));
      }
      if(mounted.current)setMessage({text:paused.current?"Migration paused. Resume when you are ready.":"Migration run finished. Review completed, failed and skipped items."});
    }catch(error){if(mounted.current)setMessage({text:errorText(error),error:true});}finally{if(mounted.current)setAction(undefined);}
  }
  const busy=!!action, counts=job?.counts, finished=counts?counts.succeeded+counts.failed+counts.skipped:0;
  const connection=cloudinaryConnectionStatus({phase:action,tested,failed:connectionFailed,dirty,saved});
  return <div className="cf-panel-stack">
    {message&&<AdminFeedback message={message}/>}
    <section className="cf-panel" aria-label="Cloudinary settings">
      <AdminPanelHeader title="Cloudinary Settings" icon="media"/>
      <form className="cf-panel-body cf-form-stack" onSubmit={save}>
        <div className={styles.card} data-tone={connection.tone} role="status" aria-live="polite" aria-atomic="true">
          <span className={styles.icon} aria-hidden="true"><AdminOutlineIcon name={connection.icon} size={25}/></span>
          <div className={styles.body}>
            <strong className={styles.heading}>Connection status</strong>
            <p className={styles.detail}>{connection.detail}</p>
            {saved?.testedAt&&!dirty&&!tested&&!connectionFailed&&<time className={styles.date} dateTime={saved.testedAt}>Last verified: {new Date(saved.testedAt).toLocaleString()}</time>}
          </div>
          <span className={styles.badge}><span className={styles.dot} aria-hidden="true"/>{connection.label}</span>
        </div>
        <fieldset className="cf-form-stack" disabled={busy} style={{border:0,padding:0,margin:0,minWidth:0}}>
          <div className="cf-field"><label htmlFor="cf-cloudinary-name">Cloud Name</label><input className="cf-input" id="cf-cloudinary-name" value={cloudName} onChange={e=>{setCloudName(e.target.value);change();}} maxLength={128} required autoComplete="off"/></div>
          <div className="cf-field"><label htmlFor="cf-cloudinary-key">API Key</label><input className="cf-input" id="cf-cloudinary-key" type="password" value={apiKey} onChange={e=>{setApiKey(e.target.value);change();}} maxLength={128} autoComplete="off" placeholder={saved?.configured&&saved.cloudName===cloudName?"Saved securely; leave blank to reuse":"Enter API key"}/></div>
          <div className="cf-field"><label htmlFor="cf-cloudinary-secret">API Secret</label><input className="cf-input" id="cf-cloudinary-secret" type="password" value={apiSecret} onChange={e=>{setApiSecret(e.target.value);change();}} maxLength={256} autoComplete="new-password" placeholder={saved?.configured&&saved.cloudName===cloudName?"Saved securely; leave blank to reuse":"Enter API secret"}/></div>
          <label className="cf-check"><input type="checkbox" className="cf-check-input" checked={enabled} onChange={e=>{setEnabled(e.target.checked);change();}}/> Enable Cloudinary image uploads and delivery</label>
          <p className="cf-field-hint">Credentials stay encrypted on the backend. New raster images are validated and uploaded automatically; the original database copy and existing CMS URLs remain available. Other media types still use the existing secure uploader.</p>
          <div className="cf-actions">
            <button type="button" className="cf-button" disabled={busy||!cloudName.trim()} onClick={()=>void test()}>{action==="test"?"Testing…":"Test Connection"}</button>
            <button type="submit" className="cf-button cf-button-primary" disabled={busy||!cloudName.trim()}>{action==="save"?"Saving…":"Save Settings"}</button>
          </div>
        </fieldset>
      </form>
    </section>
    <section className="cf-panel" aria-label="Existing media migration">
      <AdminPanelHeader title="Existing Image Migration" icon="media"/>
      <div className="cf-panel-body cf-form-stack">
        <p className="cf-panel-copy">Migration is never automatic. Start it only when ready to share existing media with Cloudinary. An independent backup of every original image and its metadata is written before transfer. Original database bytes and local files are not deleted. Exact legacy image fields are updated only after verification; old static URLs remain functional. External and unsupported image URLs are skipped.</p>
        <div className="cf-actions"><Link className="cf-button cf-button-small" href="/admin/backup">Create complete backup</Link><Link className="cf-button cf-button-small" href="/admin/media">Open Media Library</Link></div>
        {job&&counts&&<>
          <div className="cf-field"><label htmlFor="cf-cloudinary-progress">Migration progress: {finished}/{job.total}</label><progress id="cf-cloudinary-progress" value={finished} max={Math.max(1,job.total)} style={{width:"100%"}}/></div>
          <p className="cf-field-hint" role="status">Succeeded: {counts.succeeded} · Failed: {counts.failed} · Skipped: {counts.skipped} · Pending: {counts.pending} · Processing: {counts.processing}</p>
          {job.items.length>0&&<div className="cf-table-frame"><table className="cf-data-table" aria-label="Migration log"><thead><tr><th>File</th><th>Status</th><th>Backup</th><th>Attempts / result</th></tr></thead><tbody>{job.items.map(item=><tr key={item.media_id}><td data-label="File">{item.name}</td><td data-label="Status">{item.state}</td><td data-label="Backup">{item.backed_up?"Saved":"Not needed / pending"}</td><td data-label="Result">{item.attempts} · {item.error??"No error"}</td></tr>)}</tbody></table></div>}
        </>}
        <div className="cf-actions">
          <button type="button" className="cf-button cf-button-primary" disabled={busy||!saved?.enabled||dirty||!!(counts&&(counts.pending||counts.processing))} onClick={()=>void migrate("start")}>Start Migration</button>
          <button type="button" className="cf-button" disabled={busy||!saved?.enabled||dirty||!counts||(!counts.pending&&!counts.processing)} onClick={()=>void migrate("continue")}>Resume</button>
          <button type="button" className="cf-button" disabled={busy||!saved?.enabled||dirty||!counts?.failed} onClick={()=>void migrate("retry")}>Retry Failed</button>
          {action==="migration"&&<button type="button" className="cf-button" onClick={()=>{paused.current=true;}}>Pause after current image</button>}
        </div>
        {!saved?.enabled&&<p className="cf-field-hint">Save and enable verified Cloudinary settings first.</p>}
      </div>
    </section>
  </div>;
}

