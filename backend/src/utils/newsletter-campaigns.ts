import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import sanitizeHtml from "sanitize-html";
import { env } from "../config/env.js";
import { pool, query } from "../db/pool.js";
import { hasActiveSiteEmail, sendActiveSiteEmail, type SiteEmailResult } from "./email-profiles.js";

export const maxCampaignRecipients=5000;
export const newsletterUnsubscribeRoute="/api/newsletter/unsubscribe";
export const subscriptionToken=/^[1-9][0-9]{0,9}\.[A-Za-z0-9_-]{43}$/;
type Sender=typeof sendActiveSiteEmail;
type Scope={campaignId?:number;testJobId?:string};
export class CampaignProblem extends Error {
  constructor(readonly statusCode:number,message:string){super(message);}
}
export function newsletterOrigin(){
  try{
    const u=new URL(env.NEXT_PUBLIC_SITE_URL);
    const loopback=env.NODE_ENV!=="production" && ["localhost","127.0.0.1","[::1]"].includes(u.hostname);
    if(u.username || u.password || u.pathname!=="/" || u.search || u.hash || !(u.protocol==="https:" || (loopback&&u.protocol==="http:")))return;
    return u.origin;
  }catch{return;}
}
export function cleanCampaignHtml(html:string){
  return sanitizeHtml(html,{
    allowedTags:["h1","h2","h3","h4","p","br","hr","blockquote","ul","ol","li","strong","b","em","i","u","s","a","img","table","thead","tbody","tr","th","td","div","span"],
    allowedAttributes:{a:["href","title"],img:["src","alt","width","height"],td:["colspan","rowspan"],th:["colspan","rowspan"]},
    allowedSchemes:["http","https","mailto"],allowedSchemesByTag:{img:["https"]},allowProtocolRelative:false,
    transformTags:{a:(tag,attrs)=>{const href=attrs.href;return{tagName:tag,attribs:{...attrs,...(href&&href.startsWith("/")&&!href.startsWith("//")&&newsletterOrigin()?{href:newsletterOrigin()+href}:{})}};}}
  });
}
export function unsubscribeToken(id:number,email:string){
  return id+"."+createHmac("sha256",env.ENCRYPTION_KEY).update("newsletter-unsubscribe-v1\0"+id+"\0"+email.toLowerCase()).digest("base64url");
}
export async function unsubscribeFromNewsletter(token:string){
  if(!subscriptionToken.test(token))return false;
  const id=Number(token.split(".")[0]);if(!Number.isSafeInteger(id)||id>2147483647)return false;
  const row=(await query<{email:string}>("SELECT email FROM subscribers WHERE id=$1",[id])).rows[0];
  if(!row)return false;
  const expected=unsubscribeToken(id,row.email);
  if(expected.length!==token.length||!timingSafeEqual(Buffer.from(expected),Buffer.from(token)))return false;
  await query("UPDATE subscribers SET status='unsubscribed',newsletter_consent_at=NULL WHERE id=$1 AND email=$2",[id,row.email]);
  return true;
}
export function campaignMessage(c:{subject:string;content_html:string},subscriber:{id:number;email:string},isTest:boolean){
  const origin=newsletterOrigin();if(!origin)throw new CampaignProblem(503,"Set a valid public site URL for newsletter links.");
  const url=origin+newsletterUnsubscribeRoute+"#token="+unsubscribeToken(subscriber.id,subscriber.email);
  const body=cleanCampaignHtml(c.content_html);
  const plain=sanitizeHtml(body,{allowedTags:[],allowedAttributes:{}}).replace(/&amp;/g,"&").trim();
  const test=isTest?"This is a test newsletter. No bulk campaign was sent.\n\n":"";
  const testHtml=isTest?"<p><strong>This is a test newsletter. No bulk campaign was sent.</strong></p>":"";
  return {recipient:subscriber.email,subject:(isTest?"[TEST] ":"")+c.subject.slice(0,isTest?248:255),text:test+plain.slice(0,31000)+"\n\nUnsubscribe: "+url,
    html:testHtml+body+'<hr><p>You are receiving this because you subscribed to this newsletter. <a href="'+url+'">Unsubscribe</a></p>'};
}
export async function campaignQueueInstalled(){
  const r=await query<{ok:boolean}>("SELECT to_regclass('newsletter_campaign_jobs') IS NOT NULL AS ok");return r.rows[0]?.ok===true;
}
export async function campaignReady(){
  return await campaignQueueInstalled() && Boolean(newsletterOrigin()) && await hasActiveSiteEmail();
}
export async function campaignList(){
  const installed=await campaignQueueInstalled();
  if(!installed)return{items:[],ready:false,eligible:0,installed:false};
  const [r,c]=await Promise.all([
    query(`SELECT c.*, COALESCE(j.total,0)::int AS total, COALESCE(j.accepted,0)::int AS accepted,
      COALESCE(j.pending,0)::int AS pending, COALESCE(j.failed,0)::int AS failed, COALESCE(j.review,0)::int AS review,
      COALESCE(j.skipped,0)::int AS skipped, (SELECT status FROM newsletter_campaign_jobs WHERE campaign_id=c.id AND is_test ORDER BY created_at DESC LIMIT 1) AS last_test_status
      FROM newsletter_campaigns c LEFT JOIN LATERAL (SELECT count(*) AS total,
      count(*) FILTER(WHERE status='accepted') AS accepted,count(*) FILTER(WHERE status IN ('queued','sending','deferred')) AS pending,
      count(*) FILTER(WHERE status='failed') AS failed,count(*) FILTER(WHERE status='review') AS review,
      count(*) FILTER(WHERE status='skipped') AS skipped FROM newsletter_campaign_jobs WHERE campaign_id=c.id AND NOT is_test) j ON true
      ORDER BY c.created_at DESC LIMIT 200`),
    query<{count:number}>("SELECT count(*)::int AS count FROM subscribers WHERE status='active' AND newsletter_consent_at IS NOT NULL")
  ]);
  return{items:r.rows,eligible:c.rows[0]?.count??0,installed:true,ready:await campaignReady()};
}
export async function queueCampaign(id:number,expected:number){
  if(!await campaignReady())throw new CampaignProblem(503,"Activate a verified email sender and complete newsletter setup first.");
  const db=await pool.connect();
  try{
    await db.query("BEGIN");
    const c=(await db.query<{status:string;content_html:string}>("SELECT status,content_html FROM newsletter_campaigns WHERE id=$1 FOR UPDATE",[id])).rows[0];
    if(!c)throw new CampaignProblem(404,"Campaign not found.");
    if(c.status!=="draft")throw new CampaignProblem(409,"This campaign has already been queued or sent. Create a new draft.");
    if(!cleanCampaignHtml(c.content_html).trim())throw new CampaignProblem(400,"Campaign content is empty.");
    const eligible=(await db.query<{id:number}>("SELECT id FROM subscribers WHERE status='active' AND newsletter_consent_at IS NOT NULL ORDER BY id LIMIT $1",[maxCampaignRecipients+1])).rows;
    if(eligible.length>maxCampaignRecipients)throw new CampaignProblem(409,"Audience exceeds the safe per-campaign limit.");
    if(!eligible.length||eligible.length!==expected)throw new CampaignProblem(409,"The audience changed or is empty. Refresh and confirm the current recipient count.");
    await db.query(`INSERT INTO newsletter_campaign_jobs(id,campaign_id,subscriber_id,is_test)
      SELECT gen_random_uuid(),$1,id,false FROM unnest($2::int[]) AS ids(id)`,[id,eligible.map(r=>r.id)]);
    await db.query("UPDATE newsletter_campaigns SET status='queued',recipient_count=0,sent_at=NULL WHERE id=$1",[id]);
    await db.query("COMMIT");
    return {queued:eligible.length};
  }catch(e){await db.query("ROLLBACK");throw e;}finally{db.release();}
}
export async function queueCampaignTest(id:number,email:string){
  if(!await campaignReady())throw new CampaignProblem(503,"Activate a verified email sender and complete newsletter setup first.");
  const db=await pool.connect();
  try{
    await db.query("BEGIN");
    const c=(await db.query<{status:string}>("SELECT status FROM newsletter_campaigns WHERE id=$1 FOR UPDATE",[id])).rows[0];
    if(!c)throw new CampaignProblem(404,"Campaign not found.");
    const sub=(await db.query<{id:number}>("SELECT id FROM subscribers WHERE email=$1 AND status='active' AND newsletter_consent_at IS NOT NULL",[email.toLowerCase()])).rows[0];
    if(!sub)throw new CampaignProblem(409,"Subscribe and confirm this test email first.");
    const recent=await db.query("SELECT 1 FROM newsletter_campaign_jobs WHERE campaign_id=$1 AND subscriber_id=$2 AND is_test AND (status IN ('queued','sending','deferred') OR created_at>now()-interval '1 minute')",[id,sub.id]);
    if(recent.rowCount)throw new CampaignProblem(409,"A test is already queued or was recently sent. Wait before trying again.");
    const count=(await db.query<{n:number}>("SELECT count(*)::int AS n FROM newsletter_campaign_jobs WHERE is_test AND created_at>now()-interval '1 day'")).rows[0]?.n??0;
    if(count>=30)throw new CampaignProblem(429,"Daily test-send limit reached.");
    const jobId=randomUUID();
    await db.query("INSERT INTO newsletter_campaign_jobs(id,campaign_id,subscriber_id,is_test) VALUES($1,$2,$3,true)",[jobId,id,sub.id]);
    await db.query("COMMIT");
    return jobId;
  }catch(e){await db.query("ROLLBACK");throw e;}finally{db.release();}
}
type Job={id:string;campaign_id:number;subscriber_id:number|null;is_test:boolean;attempts:number};
export async function refreshCampaign(id:number){
  const db=await pool.connect();
  try{await db.query("BEGIN");await db.query("SELECT id FROM newsletter_campaigns WHERE id=$1 FOR UPDATE",[id]);
  await db.query(`WITH tally AS (SELECT count(*)::int total,
    count(*) FILTER(WHERE status='accepted')::int accepted,
    count(*) FILTER(WHERE status IN ('queued','sending','deferred'))::int pending,
    count(*) FILTER(WHERE status='review')::int review
    FROM newsletter_campaign_jobs WHERE campaign_id=$1 AND NOT is_test)
    UPDATE newsletter_campaigns c SET recipient_count=t.accepted,
      status=CASE WHEN t.pending>0 THEN 'queued' WHEN t.review>0 THEN 'needs_review'
        WHEN t.accepted=t.total THEN 'sent' WHEN t.accepted>0 THEN 'partial' ELSE 'failed' END,
      sent_at=CASE WHEN t.pending=0 AND t.accepted>0 THEN COALESCE(c.sent_at,now()) ELSE NULL END
    FROM tally t WHERE c.id=$1 AND t.total>0`,[id]);
  await db.query("COMMIT");}catch(e){await db.query("ROLLBACK");throw e;}finally{db.release();}
}
export function campaignJobTransition(result:SiteEmailResult,attempts:number){
  if(result.status==="accepted")return"accepted";
  if(result.status==="permanent")return"failed";
  if(result.status==="temporary"||result.status==="disabled")return attempts<4?"deferred":"failed";
  return"review";
}
export async function drainNewsletterCampaigns(sender:Sender=sendActiveSiteEmail,scope:Scope={},limit=2){
  const counts={accepted:0,deferred:0,failed:0,review:0,skipped:0};
  if(!await campaignQueueInstalled())return counts;
  // Expired leases are ambiguous: never automatically send the same address twice.
  const stale=await query<{campaign_id:number;is_test:boolean}>(`UPDATE newsletter_campaign_jobs SET
    status=CASE WHEN status='sending' THEN 'review' ELSE 'failed' END,lease_expires_at=NULL,updated_at=now()
    WHERE ((status='sending' AND lease_expires_at<now()) OR (status IN ('queued','deferred') AND expires_at<=now()))
    AND ($1::int IS NULL OR campaign_id=$1) AND ($2::uuid IS NULL OR id=$2)
    AND ($2::uuid IS NOT NULL OR $1::int IS NULL OR NOT is_test) RETURNING campaign_id,is_test`,[scope.campaignId??null,scope.testJobId??null]);
  for(const id of new Set(stale.rows.filter(x=>!x.is_test).map(x=>x.campaign_id)))await refreshCampaign(id);
  for(let i=0;i<Math.min(3,Math.max(0,limit));i++){
    const job=(await query<Job>(`WITH due AS(SELECT id FROM newsletter_campaign_jobs
      WHERE status IN ('queued','deferred') AND next_attempt_at<=now() AND expires_at>now()
        AND ($1::int IS NULL OR campaign_id=$1) AND ($2::uuid IS NULL OR id=$2)
        AND ($2::uuid IS NOT NULL OR $1::int IS NULL OR NOT is_test)
      ORDER BY next_attempt_at,created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      UPDATE newsletter_campaign_jobs j SET status='sending',attempts=j.attempts+1,
        lease_expires_at=now()+interval '4 minutes',updated_at=now()
      FROM due WHERE j.id=due.id RETURNING j.id,j.campaign_id,j.subscriber_id,j.is_test,j.attempts`,[scope.campaignId??null,scope.testJobId??null])).rows[0];
    if(!job)break;
    let result:SiteEmailResult={status:"permanent"};
    let status:keyof typeof counts="skipped";
    const data=(await query<{id:number;email:string;subject:string;content_html:string}>(`SELECT s.id,s.email,c.subject,c.content_html FROM subscribers s,newsletter_campaigns c
       WHERE s.id=$1 AND c.id=$2 AND s.status='active' AND s.newsletter_consent_at IS NOT NULL`,[job.subscriber_id,job.campaign_id])).rows[0];
    if(data){
      try{result=await sender({...campaignMessage(data,data,job.is_test),idempotencyKey:"contentflow-email-"+job.id});}
      catch{result={status:"unknown"};}
      status=campaignJobTransition(result,job.attempts);
    }
    const delays=[60,300,1800];
    await query(`UPDATE newsletter_campaign_jobs SET status=$2, provider=$3,provider_message_id=$4,
      next_attempt_at=now()+($5::int*interval '1 second'),lease_expires_at=NULL,updated_at=now()
      WHERE id=$1 AND status='sending' AND attempts=$6`,
      [job.id,status,result.provider?.slice(0,64)??null,result.messageId?.slice(0,255)??null,delays[job.attempts-1]??1800,job.attempts]);
    counts[status]++;
    if(!job.is_test)await refreshCampaign(job.campaign_id);
  }
  return counts;
}
export async function campaignTestStatus(id:string,campaignId:number){
  return (await query<{status:string}>("SELECT status FROM newsletter_campaign_jobs WHERE id=$1 AND campaign_id=$2 AND is_test",[id,campaignId])).rows[0]?.status;
}
export function newsletterUnsubscribePage(nonce:string){
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unsubscribe from newsletter</title>
  <style nonce="${nonce}">body{font:16px system-ui,sans-serif;background:#f6f7fd;margin:0;padding:24px}main{background:white;max-width:510px;margin:8vh auto;padding:28px;border-radius:14px}button{padding:12px;border:0;border-radius:7px;background:#3530d8;color:white;cursor:pointer}a{display:block;margin-top:18px}</style>
  <main><h1>Unsubscribe from newsletter</h1><p id="status" aria-live="polite">Confirm that you want to stop receiving newsletter emails.</p><button id="unsubscribe" disabled>Unsubscribe</button><a href="/">Return to site</a></main>
  <script nonce="${nonce}">(()=>{let token=new URLSearchParams(location.hash.slice(1)).get("token")||"";history.replaceState(null,"",location.pathname);const button=document.getElementById("unsubscribe"),status=document.getElementById("status");if(!/^[1-9][0-9]{0,9}\\.[A-Za-z0-9_-]{43}$/.test(token)){status.textContent="This link is invalid.";return;}button.disabled=false;button.addEventListener("click",async()=>{button.disabled=true;try{const r=await fetch(location.pathname,{method:"POST",credentials:"omit",headers:{"Content-Type":"application/json"},body:JSON.stringify({token})});if(r.ok){status.textContent="You have unsubscribed.";button.hidden=true;token="";}else{status.textContent="Unable to unsubscribe. Try again.";button.disabled=false;}}catch{status.textContent="Unable to unsubscribe. Try again.";button.disabled=false;}})})();</script></html>`;
}
