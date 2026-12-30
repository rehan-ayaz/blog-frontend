"use client";

import { AdminMonacoEditor } from "@/components/admin/AdminMonacoEditor";

import { useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AdminOutlineIcon } from "@/components/admin/AdminIcons";
import { AdminFeedback, AdminPageHeader, AdminPanelHeader, AdminResult, AdminStatus, AdminTable, type AdminMessage } from "@/components/admin/AdminPage";
import { useAdminResource } from "@/components/admin/useAdminResource";
import { adminFetch, adminFetchResponse } from "@/lib/admin-api";

interface SubscriberRow {
  id: number;
  email: string;
  group_name: string;
  status: string;
  created_at: string;
  newsletter_consent_at?: string | null;
}

interface ContactMessageRow {
  id: number;
  name: string;
  email: string;
  subject: string;
  message: string;
  created_at: string;
}

interface CampaignRow {
  id: number;
  subject: string;
  template_name: string;
  content_html: string;
  status: string;
  recipient_count: number;
  total: number;
  accepted: number;
  pending: number;
  failed: number;
  review: number;
  skipped: number;
  last_test_status?: string | null;
  sent_at: string | null;
  created_at: string;
}

const EMAIL_TEMPLATES: Record<string, { label: string; html: string }> = {
  announcement: {
    label: "Weekly Digest",
    html: "<h2>This Week on ContentFlow</h2><p>Here are our latest handpicked stories and tutorials for you.</p>"
  },
  product: {
    label: "Product / Feature Update",
    html: "<h2>New Release Highlights</h2><p>Discover the latest improvements and guides published on ContentFlow.</p>"
  },
  welcome: {
    label: "Welcome Series",
    html: "<h2>Welcome to ContentFlow!</h2><p>Thanks for subscribing. Expect curated articles every week.</p>"
  }
};

export default function AdminNewsletterAndContactPage() {
  const requestedTab = useSearchParams().get("tab");
  const router = useRouter();
  const tab = requestedTab === "campaigns" || requestedTab === "messages" ? requestedTab : "subscribers";
  const subs = useAdminResource<{ items: SubscriberRow[] }>("/api/admin/subscribers");
  const campaigns = useAdminResource<{ items: CampaignRow[]; ready: boolean; eligible: number; installed: boolean }>("/api/admin/newsletter/campaigns");
  const msgs = useAdminResource<{ items: ContactMessageRow[] }>("/api/admin/contact-messages");
  const [message, setMessage] = useState<AdminMessage>();

  const [newEmail, setNewEmail] = useState("");
  const [newGroup, setNewGroup] = useState("General");
  const [newConsent,setNewConsent]=useState(false);
  const [testEmail,setTestEmail]=useState("");
  const [busyCampaign,setBusyCampaign]=useState<number|null>(null);
  const [testJob,setTestJob]=useState<{campaignId:number;jobId:string;status:string}|null>(null);

  const [campSubject, setCampSubject] = useState("");
  const [campTemplate, setCampTemplate] = useState("announcement");
  const [campHtml, setCampHtml] = useState(EMAIL_TEMPLATES.announcement?.html ?? "");

  async function addSubscriber(e: FormEvent) {
    e.preventDefault();
    try {
      await adminFetch("/api/admin/subscribers", {
        method: "POST",
        body: JSON.stringify({ email: newEmail, group_name: newGroup, consent:newConsent })
      });
      setNewEmail("");
      setNewConsent(false);
      setMessage({ text: "Subscriber added." });
      subs.reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not add subscriber.", error: true });
    }
  }

  async function toggleSubscriberStatus(s: SubscriberRow,recordConsent=false) {
    const next = recordConsent || s.status === "unsubscribed" ? "active" : "unsubscribed";
    const consent=next==="active" && window.confirm("Confirm that this subscriber explicitly agreed to receive newsletter emails.");
    if(next==="active"&&!consent)return;
    try{
      await adminFetch(`/api/admin/subscribers/${s.id}`, {
        method: "PATCH",body: JSON.stringify({ status: next,consent })
      });
      setMessage({ text: next === "unsubscribed" ? "Subscriber unsubscribed." : "Newsletter consent recorded." });
      subs.reload();campaigns.reload();
    }catch(err){setMessage({text:err instanceof Error?err.message:"Could not update subscriber.",error:true});}
  }

  async function exportSubscribers() {
    const res = await adminFetchResponse("/api/admin/subscribers/export");
    if (!res.ok) return;
    const csv = await res.text();
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "subscribers.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function createCampaign(e: FormEvent) {
    e.preventDefault();
    try {
      await adminFetch("/api/admin/newsletter/campaigns", {
        method: "POST",
        body: JSON.stringify({ subject: campSubject, template_name: campTemplate, content_html: campHtml })
      });
      setCampSubject("");
      setMessage({ text: "Newsletter campaign created." });
      campaigns.reload();
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Could not create campaign.", error: true });
    }
  }

  async function processCampaign(id:number){
    // Delivery is durable; bounded requests keep the server responsive. If the
    // browser closes, the existing private scheduler or Resume can continue.
    for(let i=0;i<20;i++){
      const r=await adminFetch<{counts:Record<string,number>}>(`/api/admin/newsletter/campaigns/${id}/process`,{method:"POST",body:JSON.stringify({})});
      campaigns.reload();
      if(!Object.values(r.counts).some(Boolean))break;
      if(i<19)await new Promise(resolve=>setTimeout(resolve,3200));
    }
  }
  async function sendCampaign(id: number) {
    const eligible=campaigns.data?.eligible??0;
    if(!eligible||!window.confirm(`Send this newsletter to ${eligible} active, opted-in subscribers? Each will receive a separate email.`))return;
    setBusyCampaign(id);
    try{
      const r=await adminFetch<{queued:number}>(`/api/admin/newsletter/campaigns/${id}/send`, {method:"POST",body:JSON.stringify({confirm:true,expectedRecipients:eligible})});
      setMessage({text:`${r.queued} recipients queued. Delivery results are tracked below.`});
      campaigns.reload();await processCampaign(id);
      setMessage({text:"Processing finished for this batch. Check the actual delivery counts; deferred messages can be resumed."});
    }catch(err){setMessage({text:err instanceof Error?err.message:"Campaign could not be processed.",error:true});}
    finally{setBusyCampaign(null);campaigns.reload();}
  }
  async function resumeCampaign(id:number){
    setBusyCampaign(id);
    try{await processCampaign(id);setMessage({text:"Queue checked; see actual delivery counts."});}
    catch(err){setMessage({text:err instanceof Error?err.message:"Queue could not be processed.",error:true});}
    finally{setBusyCampaign(null);campaigns.reload();}
  }
  async function sendTest(id:number){
    if(!testEmail.trim()||!window.confirm("Send a test only to "+testEmail.trim()+"? No bulk recipients will be queued."))return;
    setBusyCampaign(id);
    try{
      const r=await adminFetch<{status:string;jobId:string}>(`/api/admin/newsletter/campaigns/${id}/test`,{method:"POST",body:JSON.stringify({email:testEmail.trim()})});
      setTestJob({campaignId:id,...r});
      setMessage({text:r.status==="accepted"?"Test accepted by the email provider. Check the recipient inbox.":"Test status: "+r.status+". No bulk campaign was sent."});
    }catch(err){setMessage({text:err instanceof Error?err.message:"Test could not be sent.",error:true});}
    finally{setBusyCampaign(null);campaigns.reload();}
  }
  async function resumeTest(){
    if(!testJob)return;setBusyCampaign(testJob.campaignId);
    try{const r=await adminFetch<{status:string}>(`/api/admin/newsletter/campaigns/${testJob.campaignId}/process`,{method:"POST",body:JSON.stringify({testJobId:testJob.jobId})});setTestJob({...testJob,status:r.status});setMessage({text:"Test status: "+r.status});}
    catch(err){setMessage({text:err instanceof Error?err.message:"Could not check the test.",error:true});}
    finally{setBusyCampaign(null);}
  }

  async function deleteCampaign(id: number) {
    try{await adminFetch(`/api/admin/newsletter/campaigns/${id}`, { method: "DELETE" });
    setMessage({ text: "Campaign deleted." });campaigns.reload();}
    catch(err){setMessage({text:err instanceof Error?err.message:"Could not delete draft.",error:true});}
  }

  async function deleteSub(id: number) {
    await adminFetch(`/api/admin/subscribers/${id}`, { method: "DELETE" });
    setMessage({ text: "Subscriber removed." });
    subs.reload();
  }

  async function deleteMsg(id: number) {
    await adminFetch(`/api/admin/contact-messages/${id}`, { method: "DELETE" });
    setMessage({ text: "Message deleted." });
    msgs.reload();
  }

  return (
    <div className="cf-workspace">
      <AdminPageHeader
        title="Newsletter & Contact Messages"
        description="Manage newsletter subscribers, email templates & campaigns, CSV exports, and contact form submissions."
        actions={
          <button type="button" className="cf-button" onClick={exportSubscribers}>
            Export Subscribers CSV
          </button>
        }
      />
      {message && <AdminFeedback message={message} />}

      <nav className="cf-filter-tabs mb-3">
        <button type="button" className="cf-button cf-button-small cf-filter-tab" aria-current={tab === "subscribers" ? "page" : undefined} onClick={() => router.replace("/admin/newsletter?tab=subscribers", { scroll: false })}>
          Newsletter Subscribers ({subs.data?.items.length ?? 0})
        </button>
        <button type="button" className="cf-button cf-button-small cf-filter-tab" aria-current={tab === "campaigns" ? "page" : undefined} onClick={() => router.replace("/admin/newsletter?tab=campaigns", { scroll: false })}>
          Campaigns & Templates ({campaigns.data?.items.length ?? 0})
        </button>
        <button type="button" className="cf-button cf-button-small cf-filter-tab" aria-current={tab === "messages" ? "page" : undefined} onClick={() => router.replace("/admin/newsletter?tab=messages", { scroll: false })}>
          Contact Submissions ({msgs.data?.items.length ?? 0})
        </button>
      </nav>

      {tab === "subscribers" ? (
        <>
          <section className="cf-panel mb-4">
            <AdminPanelHeader title="Add Subscriber" icon="engagement" />
            <form onSubmit={addSubscriber} className="cf-panel-body cf-form">
              <div className="cf-form-grid">
                <label className="cf-field">
                  <span className="cf-field-label">Email Address</span>
                  <input type="email" required className="cf-input" placeholder="reader@example.com" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
                </label>
                <label className="cf-field">
                  <span className="cf-field-label">Group</span>
                  <input className="cf-input" value={newGroup} onChange={(e) => setNewGroup(e.target.value)} />
                </label>
              </div>
              <div className="cf-actions mt-3">
                <label className="cf-check"><input type="checkbox" checked={newConsent} onChange={e=>setNewConsent(e.target.checked)} /> Subscriber explicitly consented to newsletter emails</label>
                <button type="submit" className="cf-button cf-button-primary">Add Subscriber</button>
              </div>
            </form>
          </section>

          <section className="cf-panel">
            <AdminPanelHeader title="Subscribers" icon="engagement" />
            <AdminResult {...subs} empty="No subscribers yet" icon="engagement">
              {(subs.data?.items.length ?? 0) > 0 && (
                <AdminTable
                  label="Subscribers" searchFields={["email","group_name"]} filter={{ label: "Status", value: (item) => item.status }}
                  rows={subs.data!.items}
                  columns={[
                    { title: "Email", layout: "wide", cell: (s) => <span className="cf-cell-title">{s.email}</span> },
                    { title: "Group", cell: (s) => s.group_name },
                    { title: "Status", cell: (s) => <AdminStatus value={s.status} /> },
                    { title:"Newsletter consent",cell:(s)=>s.newsletter_consent_at?"Recorded":"Not recorded" },
                    {
                      title: "Actions",
                      layout: "actions",
                      cell: (s) => (
                        <div className="cf-actions">
                          <button type="button" className="cf-button cf-button-small" onClick={() => toggleSubscriberStatus(s)}>
                            {s.status === "unsubscribed" ? "Reactivate with consent" : "Unsubscribe"}
                          </button>
                          {s.status==="active"&&!s.newsletter_consent_at&&<button type="button" className="cf-button cf-button-small" onClick={()=>toggleSubscriberStatus(s,true)}>Record consent</button>}
                          <button type="button" className="cf-button cf-button-small cf-button-danger" onClick={() => deleteSub(s.id)}>
                            <AdminOutlineIcon name="trash" size={14} /> Remove
                          </button>
                        </div>
                      )
                    }
                  ]}
                />
              )}
            </AdminResult>
          </section>
        </>
      ) : tab === "campaigns" ? (
        <>
          <section className="cf-panel mb-4">
            <AdminPanelHeader title="Create Newsletter Campaign" icon="marketing" />
            <form onSubmit={createCampaign} className="cf-panel-body cf-form">
              <div className="cf-form-grid">
                <label className="cf-field">
                  <span className="cf-field-label">Campaign Subject</span>
                  <input className="cf-input" required placeholder="Weekly Editorial Digest" value={campSubject} onChange={(e) => setCampSubject(e.target.value)} />
                </label>
                <label className="cf-field">
                  <span className="cf-field-label">Email Template</span>
                  <select
                    className="cf-select"
                    value={campTemplate}
                    onChange={(e) => {
                      const k = e.target.value;
                      setCampTemplate(k);
                      if (EMAIL_TEMPLATES[k]) setCampHtml(EMAIL_TEMPLATES[k].html);
                    }}
                  >
                    {Object.entries(EMAIL_TEMPLATES).map(([k, t]) => (
                      <option key={k} value={k}>{t.label}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="cf-field mt-3">
                <label htmlFor="cf-campaign-html" className="cf-field-label">Email Content (HTML)</label>
                <AdminMonacoEditor id="cf-campaign-html" label="Email Content (HTML)" language="html" rows={5} value={campHtml} onChange={setCampHtml} />
              </div>
              <div className="cf-actions mt-3">
                <button type="submit" className="cf-button cf-button-primary">Save Draft Campaign</button>
              </div>
            </form>
          </section>

          <section className="cf-panel">
            <AdminPanelHeader title="Campaign History" icon="marketing" />
            <div className="cf-panel-body cf-form-stack">
              <p className="cf-muted" role="status">{campaigns.data?.ready?"Active mail sender ready.":"Activate a verified email sender in Settings → SMTP."} Eligible opted-in recipients: {campaigns.data?.eligible??0}</p>
              <label className="cf-field"><span>Test subscriber email</span><input type="email" className="cf-input" placeholder="Already subscribed test email" value={testEmail} onChange={e=>setTestEmail(e.target.value)}/></label>
              <p className="cf-muted">Send Test delivers only to this address; it does not change campaign history or queue bulk recipients. Accepted means the provider accepted the message, not confirmed inbox delivery.</p>
              {testJob&&<div className="cf-actions"><span>Latest test: {testJob.status}</span>{["queued","deferred"].includes(testJob.status)&&<button className="cf-button cf-button-small" disabled={busyCampaign!==null} onClick={resumeTest}>Retry due test</button>}</div>}
            </div>
            <AdminResult {...campaigns} empty="No campaigns created yet" icon="marketing">
              {(campaigns.data?.items.length ?? 0) > 0 && (
                <AdminTable
                  label="Campaigns" searchFields={["subject","template_name"]} filter={{ label: "Status", value: (item) => item.status }}
                  rows={campaigns.data!.items}
                  columns={[
                    { title: "Subject", layout: "wide", cell: (c) => <span className="cf-cell-title">{c.subject}</span> },
                    { title: "Template", cell: (c) => EMAIL_TEMPLATES[c.template_name]?.label || c.template_name },
                    { title: "Status", cell: (c) => <AdminStatus value={c.status} /> },
                    { title:"Accepted / Total",cell:(c)=>`${c.accepted??0} / ${c.total??0}` },
                    { title:"Delivery details",cell:(c)=><span>Pending {c.pending??0} · Failed {c.failed??0} · Review {c.review??0} · Skipped {c.skipped??0}{c.last_test_status ? " · Test: "+c.last_test_status : ""}</span> },
                    {
                      title: "Actions",
                      layout: "actions",
                      cell: (c) => (
                        <div className="cf-actions">
                          <button type="button" className="cf-button cf-button-small" disabled={busyCampaign!==null||!campaigns.data?.ready||!testEmail.trim()} onClick={()=>sendTest(c.id)}>Send Test</button>
                          {c.status==="draft"&&<button type="button" className="cf-button cf-button-small cf-button-primary" disabled={busyCampaign!==null||!campaigns.data?.ready||!campaigns.data.eligible} onClick={()=>sendCampaign(c.id)}>Send Now</button>}
                          {c.pending>0&&<button type="button" className="cf-button cf-button-small" disabled={busyCampaign!==null||!campaigns.data?.ready} onClick={()=>resumeCampaign(c.id)}>{busyCampaign===c.id?"Processing…":"Resume queue"}</button>}
                          {c.status==="draft"&&<button type="button" className="cf-button cf-button-small cf-button-danger" disabled={busyCampaign!==null} onClick={()=>deleteCampaign(c.id)}><AdminOutlineIcon name="trash" size={14} /> Delete</button>}
                        </div>
                      )
                    }
                  ]}
                />
              )}
            </AdminResult>
          </section>
        </>
      ) : (
        <section className="cf-panel">
          <AdminPanelHeader title="Contact Form Submissions" icon="engagement" />
          <AdminResult {...msgs} empty="No contact submissions yet" icon="engagement">
            {(msgs.data?.items.length ?? 0) > 0 && (
              <AdminTable
                label="Contact Messages" searchFields={["name","email","subject"]}
                rows={msgs.data!.items}
                columns={[
                  { title: "Sender", cell: (m) => <><span className="cf-cell-title">{m.name}</span><span className="cf-cell-meta">{m.email}</span></> },
                  { title: "Subject & Message", layout: "wide", cell: (m) => <><strong>{m.subject}</strong><p className="mb-0 small">{m.message}</p></> },
                  { title: "Date", cell: (m) => new Date(m.created_at).toLocaleDateString() },
                  {
                    title: "Actions",
                    layout: "actions",
                    cell: (m) => (
                      <button type="button" className="cf-button cf-button-small cf-button-danger" onClick={() => deleteMsg(m.id)}>
                        <AdminOutlineIcon name="trash" size={14} /> Delete
                      </button>
                    )
                  }
                ]}
              />
            )}
          </AdminResult>
        </section>
      )}
    </div>
  );
}
