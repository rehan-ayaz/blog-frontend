"use client";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AdminFeedback, AdminPanelHeader, type AdminMessage } from "@/components/admin/AdminPage";
import { adminFetch } from "@/lib/admin-api";
import { DEFAULT_FORM_EMAIL_TEMPLATE, renderFormEmail, type EmailBrand, type EmailFormField, type FormEmailTemplate } from "@/backend/src/utils/form-email-template";
import styles from "./FormEmailTemplatePanel.module.css";

type PreviewForm = {id:number;name:string};
type Preview = {name:string;fields:EmailFormField[];data:Record<string,unknown>;attachments:{field_name:string;file_name:string}[]};
const sampleFields:EmailFormField[] = [
  {name:"name",label:"Full name",type:"text"}, {name:"email",label:"Email address",type:"email"},
  {name:"subject",label:"Subject",type:"text"},{name:"message",label:"Message",type:"textarea"}
];
function previewFields(name:string, fields:EmailFormField[]):Preview {
  const data:Record<string,unknown>={};
  const attachments:Preview["attachments"]=[];
  for(const f of fields) {
    if(f.visible===false || ["hidden","password","html","heading","paragraph","divider","pagebreak"].includes(f.type)) continue;
    const opts=Array.isArray(f.options)?f.options:[];
    if(["file","multifile"].includes(f.type)) {attachments.push({field_name:f.name,file_name:"example-document.pdf"}); continue;}
    if(opts.length && ["select","radio","checkbox","multiselect"].includes(f.type)){
      const first=opts[0]?.value ?? "Option";
      data[f.name]=f.type==="multiselect"||f.type==="checkbox"?[first]:first;
    } else if(f.type==="email") data[f.name]="alex@example.com";
    else if(f.type==="phone") data[f.name]="+1 555 010 2020";
    else if(f.type==="textarea") data[f.name]="Hello! I'd like to learn more about your services.\nThank you for your time.";
    else if(["yesno","toggle","consent"].includes(f.type)) data[f.name]=true;
    else if(f.type==="date") data[f.name]="2026-12-23";
    else if(["number","range","rating","currency"].includes(f.type)) data[f.name]="5";
    else if(["url","website"].includes(f.type)) data[f.name]="https://example.com";
    else if(["image","signature"].includes(f.type)) data[f.name]="Sample";
    else if(/name/i.test(f.label)) data[f.name]="Alex Morgan";
    else data[f.name]="Sample "+(f.label||f.name).toLowerCase();
  }
  return {name, fields, data, attachments};
}
export function FormEmailTemplatePanel() {
  const [template,setTemplate]=useState<FormEmailTemplate>(DEFAULT_FORM_EMAIL_TEMPLATE);
  const [brand,setBrand]=useState<EmailBrand>({siteName:"ContentFlow",siteUrl:""});
  const [forms,setForms]=useState<PreviewForm[]>([]);
  const [selected,setSelected]=useState("");
  const [preview,setPreview]=useState<Preview>(previewFields("Contact inquiry",sampleFields));
  const [ready,setReady]=useState(false);
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [notice,setNotice]=useState<AdminMessage>();
  const [format,setFormat]=useState<"desktop"|"mobile">("desktop");
  const update=<K extends keyof FormEmailTemplate>(key:K,value:FormEmailTemplate[K])=>setTemplate(t=>({...t,[key]:value}));
  async function load() {
    setLoading(true);setNotice(undefined);
    try{
      const result=await adminFetch<{template:FormEmailTemplate;brand:EmailBrand;forms:PreviewForm[]}>("/api/admin/forms/email-template");
      setTemplate(result.template);setBrand(result.brand);setForms(result.forms);setReady(true);
      if(result.forms[0])setSelected(String(result.forms[0].id));
    }catch(e){setNotice({text:e instanceof Error?e.message:"Could not load template.",error:true});}
    finally{setLoading(false);}
  }
  useEffect(()=>{void load();},[]);
  useEffect(()=>{
    if(!selected){setPreview(previewFields("Contact inquiry",sampleFields));return;}
    let live=true;
    void adminFetch<{form:{name:string};fields:EmailFormField[]}>("/api/admin/forms/"+selected).then(r=>{
      if(live)setPreview(previewFields(r.form.name,r.fields));
    }).catch(()=>{if(live)setPreview(previewFields("Contact inquiry",sampleFields));});
    return()=>{live=false;};
  },[selected]);
  const email=useMemo(()=>renderFormEmail({template,brand,formName:preview.name,fields:preview.fields,data:preview.data,attachments:preview.attachments,submissionId:"EXAMPLE",submittedAt:"23 Dec 2026, 10:30 AM"}),[template,brand,preview]);
  async function save(event:FormEvent){
    event.preventDefault();setSaving(true);setNotice(undefined);
    try {
      const result=await adminFetch<{template:FormEmailTemplate}>("/api/admin/forms/email-template",{method:"PUT",body:JSON.stringify(template)});
      setTemplate(result.template);setNotice({text:"Email template saved. All future admin form notifications will use it."});
    }catch(e){setNotice({text:e instanceof Error?e.message:"Could not save template.",error:true});}
    finally{setSaving(false);}
  }
  return <section className="cf-panel">
    <AdminPanelHeader title="Form Email Template" icon="engagement"/>
    <div className="cf-panel-body">
      <p className="cf-panel-copy">One shared notification design for all forms. Each email automatically includes the form name, submitted fields, submission reference and site branding.</p>
      {notice&&<AdminFeedback message={notice}/>}
      {loading?<p>Loading template…</p>:!ready?<button className="cf-button" type="button" onClick={()=>void load()}>Retry</button>:
      <div className={styles.grid}>
        <form onSubmit={save} className={styles.controls}>
          <label className="cf-field"><span>Header heading</span><input className="cf-input" maxLength={120} value={template.header} onChange={e=>update("header",e.target.value)}/></label>
          <label className="cf-field"><span>Header message</span><textarea className="cf-input" rows={4} maxLength={1000} value={template.intro} onChange={e=>update("intro",e.target.value)}/></label>
          <label className="cf-field"><span>Footer message</span><textarea className="cf-input" rows={5} maxLength={1000} value={template.footer} onChange={e=>update("footer",e.target.value)}/></label>
          <label className="cf-field"><span>Accent color</span><div className={styles.color}><input className="cf-input" type="color" value={template.accent} onChange={e=>update("accent",e.target.value)}/><code>{template.accent}</code></div></label>
          <label className="cf-check"><input type="checkbox" className="cf-check-input" checked={template.showLogo} onChange={e=>update("showLogo",e.target.checked)}/> Use current site logo</label>
          <label className="cf-field"><span>Public logo website URL (optional)</span><input className="cf-input" type="url" placeholder={brand.siteUrl} value={template.publicSiteUrl} onChange={e=>update("publicSiteUrl",e.target.value)} maxLength={300}/><small className="cf-field-hint">Use your public HTTPS website so relative logo images work for external recipients. Leave blank to use the configured site address. The CMS button always points to this installation.</small></label>
          <div className="cf-row-actions"><button className="cf-button" type="button" onClick={()=>setTemplate(DEFAULT_FORM_EMAIL_TEMPLATE)} disabled={saving}>Reset to default</button><button className="cf-button cf-button-primary" type="submit" disabled={saving}>{saving?"Saving…":"Save Template"}</button></div>
          <small className="cf-field-hint">The preview has sample data only. Passwords and hidden fields are excluded; attachments are listed securely, without private download URLs. Visitor confirmations remain separate.</small>
        </form>
        <div className={styles.preview}>
          <div className={styles.toolbar}>
            <label className="cf-field"><span>Preview form</span><select className="cf-input" value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Example contact form</option>{forms.map(f=><option key={f.id} value={String(f.id)}>{f.name}</option>)}</select></label>
            <div className="cf-row-actions" aria-label="Email preview width"><button type="button" className={"cf-button cf-button-small "+(format==="desktop"?"cf-button-primary":"")} onClick={()=>setFormat("desktop")}>Desktop</button><button type="button" className={"cf-button cf-button-small "+(format==="mobile"?"cf-button-primary":"")} onClick={()=>setFormat("mobile")}>Mobile</button></div>
          </div>
          <div className={styles.frame}><iframe title="Live form email template preview" sandbox="" srcDoc={email.html} className={format==="mobile"?styles.mobile:undefined}/></div>
        </div>
      </div>}
    </div>
  </section>;
}
