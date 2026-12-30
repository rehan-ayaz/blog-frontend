import { randomUUID } from "node:crypto";
import { z } from "zod";
import { query } from "../db/pool.js";
import { decryptSecret, encryptSecret } from "./crypto.js";
import { deliverSiteSmtpMessage, getSmtpConfig, safeReplyTo, verifySmtpConfig } from "./smtp.js";
import { getOAuthConnection, sendOAuthEmail } from "./email-oauth.js";

type Transport = "smtp" | "resend-api" | "oauth";
type Region = { id: string; label: string; host: string; username?: string };
const zone = (id: string, label: string, host: string, username?: string): Region => ({ id, label, host, username });
const standard = (host: string, username?: string): Region[] => [zone("default", "Default", host, username)];
const ses = ["us-east-1","us-east-2","us-west-1","us-west-2","ca-central-1","eu-west-1","eu-west-2","eu-west-3","eu-central-1","ap-south-1","ap-southeast-1","ap-southeast-2","ap-northeast-1","ap-northeast-2","sa-east-1"];
type Preset = { regions: Region[]; transports?: Transport[]; suffixes?: string[]; ports?: number[] };
const presets = {
  resend: {regions: standard("smtp.resend.com", "resend"), transports:["resend-api","smtp"]},
  sendgrid: {regions: standard("smtp.sendgrid.net", "apikey")},
  "amazon-ses": {regions:ses.map(r=>zone(r,r,"email-smtp."+r+".amazonaws.com")), ports:[465,587]},
  gmail: {regions:standard(""), transports:["oauth"]},
  outlook: {regions:standard(""), transports:["oauth"]},
  "zoho-mail": {regions:[zone("us-personal","US personal","smtp.zoho.com"),zone("us-paid","US organization","smtppro.zoho.com"),zone("custom","Other Zoho region","")],suffixes:["zoho.com","zoho.eu","zoho.in","zoho.com.au","zoho.jp","zoho.ca","zoho.sa","zohocloud.ca"], ports:[465,587]},
  other: {regions:standard(""), suffixes:[]}
} satisfies Record<string,Preset>;
export type ProviderId = keyof typeof presets;
const storageKey = "contentflow_email_profiles";
const ids = Object.keys(presets) as ProviderId[];
export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && Object.hasOwn(presets, value);
}
function oauthId(id: ProviderId): id is "gmail" | "outlook" { return id === "gmail" || id === "outlook"; }
function presetOf(id: ProviderId): Preset { return presets[id]; }
const clean = (n:number)=>z.string().trim().max(n).refine(v=>!/[\r\n\u0000]/.test(v));
const fromEmail = z.union([z.literal(""), z.string().trim().max(254).email()]);
const input = z.object({
  host:clean(253).optional(),port:z.number().int().optional(),username:clean(254).optional(),
  fromEmail:fromEmail.optional(),fromName:clean(100).optional(), region:clean(40).optional(),
  transport:z.enum(["smtp","resend-api","oauth"]).optional(),
  password:z.string().max(512).refine(v=>!/[\r\n\u0000]/.test(v)).optional(),clearPassword:z.boolean().optional()
}).strict();
const profileShape = z.object({
  host:z.string(),port:z.number().int(),username:z.string(),password:z.string(),fromEmail,fromName:z.string(),
  region:z.string(),transport:z.enum(["smtp","resend-api","oauth"]),rev:z.string(),verified:z.boolean(),testAccepted:z.boolean(),oauthRevision:z.string().nullable()
});
const provider = z.custom<ProviderId>(isProviderId);
const stateShape = z.object({
  profiles:z.partialRecord(provider,profileShape),
  active:z.object({id:provider,profile:profileShape}).nullable().optional()
});
type Profile = z.infer<typeof profileShape>;
type State = z.infer<typeof stateShape>;
/** Keep supported profiles when an older installation stored additional providers.
 * An unsupported active sender stays disabled, never falls back to legacy SMTP. */
export function parseEmailProfileState(value: unknown): State {
  if (!value || typeof value !== "object" || Array.isArray(value)) return stateShape.parse(value);
  const stored = value as Record<string, unknown>;
  const profiles = stored.profiles && typeof stored.profiles === "object" && !Array.isArray(stored.profiles)
    ? Object.fromEntries(Object.entries(stored.profiles).filter(([id]) => isProviderId(id)))
    : stored.profiles;
  const active = stored.active;
  const retiredActive = active && typeof active === "object" && !Array.isArray(active) &&
    !isProviderId((active as Record<string, unknown>).id);
  return stateShape.parse({ ...stored, profiles, ...(retiredActive ? {active: null} : {}) });
}

export type SiteEmail = {recipient:string;subject:string;text:string;html?:string;replyTo?:string;idempotencyKey?:string};
export type SiteEmailStatus = "disabled" | "accepted" | "temporary" | "permanent" | "unknown";
export type SiteEmailResult = {status:SiteEmailStatus;provider?:string;messageId?:string};
export class EmailProfileError extends Error {
  constructor(readonly statusCode:number,message:string) { super(message); }
}
const invalid = (message:string) => new EmailProfileError(400,message);
const stale = () => new EmailProfileError(409,"Settings changed. Reload the page and try again.");

export function providerSchema(id:ProviderId) {
  const preset=presetOf(id);
  return {transportOptions:preset.transports ?? ["smtp"] as Transport[], regions:preset.regions, editableHost:Boolean(preset.suffixes),
    ports:preset.ports??[587,465,2525]};
}
function defaults(id:ProviderId):Profile {
  const s=providerSchema(id), d=s.regions[0]!;
  return {host:d.host, port:s.ports[0]!, username:d.username??"",password:"",fromEmail:"",fromName:"",region:d.id,
    transport:s.transportOptions[0]!,rev:"",verified:false,testAccepted:false,oauthRevision:null};
}
function ready(p:Profile, oauthConnected=false) {
  if(p.transport==="oauth") return oauthConnected;
  if(p.transport==="resend-api") return !!p.fromEmail && /^re_[A-Za-z0-9_-]+$/.test(p.password);
  return !!(p.host && p.username && p.password && p.fromEmail);
}
async function readState() {
  const result=await query<{value:unknown}>("SELECT value FROM settings WHERE key=$1 AND is_encrypted",[storageKey]);
  const raw=result.rows[0]?.value;
  if(raw===undefined) return {raw:null,state:{profiles:{}} as State};
  if(typeof raw!=="string") throw new Error("Email settings unreadable");
  return {raw,state:parseEmailProfileState(JSON.parse(decryptSecret(raw)))};
}
async function writeState(raw:string|null,state:State) {
  const value=JSON.stringify(encryptSecret(JSON.stringify(stateShape.parse(state))));
  const result=raw===null
    ? await query("INSERT INTO settings (key,value,is_encrypted) VALUES ($1,$2::jsonb,TRUE) ON CONFLICT DO NOTHING",[storageKey,value])
    : await query("UPDATE settings SET value=$2::jsonb,updated_at=NOW() WHERE key=$1 AND is_encrypted AND value=$3::jsonb",[storageKey,value,JSON.stringify(raw)]);
  if(result.rowCount!==1) throw stale();
}
async function legacy() {
  const config=await getSmtpConfig();
  const p:Profile={...defaults("other"),host:config.host,port:config.port,username:config.username,password:config.password,fromEmail:config.fromEmail,fromName:config.fromName};
  return {profile:p,enabled:config.enabled};
}
async function existing(state:State,id:ProviderId) {
  return state.profiles[id] ?? (id==="other" ? (await legacy()).profile : defaults(id));
}
async function activeProfile(state:State) {
  if(state.active!==undefined) return state.active;
  const l=await legacy();
  return l.enabled && ready(l.profile) ? {id:"other" as const,profile:l.profile}:null;
}

export function combineProfile(id:ProviderId,body:unknown,previous:Profile=defaults(id)):Profile {
  const parsed=input.safeParse(body);
  if(!parsed.success) throw invalid("Check the settings fields and try again.");
  const i=parsed.data,s=providerSchema(id),preset=presetOf(id);
  const transport=i.transport??previous.transport, region=i.region??previous.region;
  const r=s.regions.find(r=>r.id===region);
  if(!s.transportOptions.includes(transport)||!r) throw invalid("Choose a supported transport and region.");
  const port=transport==="smtp" ? i.port??previous.port : 587;
  if(!s.ports.includes(port)) throw invalid("Choose a documented TLS port.");
  const host=transport==="oauth" ? "" : (r.host || (i.host??previous.host)).toLowerCase();
  if(transport==="smtp"&&host) {
    if(!/^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i.test(host))
      throw invalid("Enter the provider's public SMTP hostname.");
    if(!r.host && preset.suffixes?.length && !preset.suffixes.some(s=>host.endsWith("."+s)))
      throw invalid("Use a hostname from this provider's account settings.");
  }
  const username=transport==="oauth" ? "" : (r.username??i.username??previous.username);
  const boundaryChanged=previous.host!==host || previous.port!==port || previous.username!==username || previous.transport!==transport;
  const password=transport==="oauth"||i.clearPassword?"":i.password || (boundaryChanged?"":previous.password);
  const p:Profile={...previous,transport,host,port,username,password,region,
    fromEmail:i.fromEmail??previous.fromEmail,fromName:i.fromName??previous.fromName};
  if(!previous.rev || ["host","port","username","password","region","transport","fromEmail","fromName"].some(k=>p[k as keyof Profile]!==previous[k as keyof Profile]))
    return {...p,rev:randomUUID(),verified:false,testAccepted:false,oauthRevision:null};
  return p;
}

async function presentation(state:State,id:ProviderId) {
  const p=await existing(state,id);
  const a=await activeProfile(state);
  const oauth=oauthId(id)?await getOAuthConnection(id):undefined;
  const currentRevision=p.transport!=="oauth"||Boolean(oauth?.connected && oauth.revision===p.oauthRevision);
  return {settings:{host:p.host,port:p.port,username:p.username,hasPassword:!!p.password,fromEmail:p.fromEmail,fromName:p.fromName,region:p.region,transport:p.transport,
    configured:ready(p,oauth?.connected), verified:p.verified&&currentRevision,testAccepted:p.testAccepted&&currentRevision,
    canActivate:p.verified&&p.testAccepted&&currentRevision},
    schema:providerSchema(id),active:a?.id===id,activeDraft:a?.id===id && a.profile.rev===p.rev,oauth};
}
export async function listEmailProfiles() {
  const {state}=await readState();
  const a=await activeProfile(state);
  const old=await legacy();
  const [g,o]=await Promise.all([getOAuthConnection("gmail"),getOAuthConnection("outlook")]);
  return {activeProvider:a?.id??null,providers:ids.map(id=>{
    const p=state.profiles[id] ?? (id==="other"?old.profile:defaults(id));
    const oauth=id==="gmail"?g:id==="outlook"?o:undefined;
    return {id,saved:Boolean(state.profiles[id]),available:oauth?.available??true,configured:ready(p,oauth?.connected),verified:p.verified&&(p.transport!=="oauth" || Boolean(oauth?.connected&&oauth.revision===p.oauthRevision)), needsAttention:Boolean(a?.id===id&&oauth&&(!oauth.connected||oauth.revision!==a.profile.oauthRevision))};
  })};
}
export async function getEmailProfile(id:ProviderId) { return presentation((await readState()).state,id); }
export async function saveEmailProfile(id:ProviderId,body:unknown) {
  const {state,raw}=await readState();
  state.profiles[id]=combineProfile(id,body,await existing(state,id));
  await writeState(raw,state);
  return presentation(state,id);
}

function toSmtp(p:Profile) {
  return {host:p.host,port:p.port,username:p.username,password:p.password,fromEmail:p.fromEmail,fromName:p.fromName,enabled:true};
}
export async function verifyEmailProfile(id:ProviderId) {
  const {state,raw}=await readState();
  const p=state.profiles[id];
  if(!p) throw invalid("Save the provider settings first.");
  if(oauthId(id)) {
    const o=await getOAuthConnection(id);
    if(!o.available||!o.connected||!o.revision) throw invalid("Connect the mailbox first.");
    if(p.oauthRevision!==o.revision) p.testAccepted=false;
    p.oauthRevision=o.revision;
  } else {
    if(p.transport==="resend-api") throw invalid("Send an admin test email to verify this API key and sender.");
    if(!ready(p)) throw invalid("Complete the sender and credentials first.");
    try { await verifySmtpConfig(toSmtp(p)); }
    catch { throw new EmailProfileError(422,"Connection verification failed. Check the provider's sign-in, TLS port, and account setup."); }
  }
  p.verified=true;
  await writeState(raw,state);
  return {verified:true};
}
export async function sendResendMail(p:Pick<Profile,"fromName"|"fromEmail"|"password">,m:SiteEmail,fetcher:typeof fetch=fetch):Promise<SiteEmailResult> {
  const eventId=m.idempotencyKey?.match(/^contentflow-email-([0-9a-f-]{36})$/i)?.[1];
  try {
    const response=await fetcher("https://api.resend.com/emails",{
      method:"POST", redirect:"error", signal:AbortSignal.timeout(6000),
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+p.password,
        ...(m.idempotencyKey?{"Idempotency-Key":m.idempotencyKey}:{})},
      body:JSON.stringify({from:p.fromName?p.fromName.replace(/[<>,"]/g,"")+" <"+p.fromEmail+">":p.fromEmail,
        to:[m.recipient],subject:m.subject,text:m.text,...(m.html?{html:m.html}:{}),...(m.replyTo?{reply_to:m.replyTo}:{}),...(eventId?{tags:[{name:"contentflow_id",value:eventId}]}:{})})
    });
    if(response.ok) {
      const {id}=await response.json() as {id?:unknown};
      if(typeof id==="string" && /^[0-9a-z-]{1,120}$/i.test(id)) return {status:"accepted",provider:"resend",messageId:id};
      return {status:"unknown",provider:"resend"};
    }
    if(response.status===429) return {status:"temporary",provider:"resend"};
    // Transport failures and upstream 5xx can be ambiguous. Do not automatically
    // retry through a different account if an administrator changes providers.
    if(response.status>=500) return {status:"unknown",provider:"resend"};
    return {status:"permanent",provider:"resend"};
  } catch { return {status:"unknown",provider:"resend"}; }
}
async function send(id:ProviderId,p:Profile,message:SiteEmail):Promise<SiteEmailResult> {
  const recipient=safeReplyTo(message.recipient);
  if(!recipient) return {status:"permanent",provider:id};
  const m={ ...message,recipient, subject:message.subject.replace(/[\r\n]+/g," ").slice(0,255),
    text:message.text.slice(0,32000),replyTo:safeReplyTo(message.replyTo) };
  if(oauthId(id)) {
    if(!p.oauthRevision) return {status:"disabled",provider:id};
    return sendOAuthEmail(id,{...m,fromEmail:p.fromEmail||undefined,fromName:p.fromName||undefined},p.oauthRevision);
  }
  if(!ready(p)) return {status:"disabled",provider:id};
  if(p.transport==="resend-api") return sendResendMail(p,m);
  return {...await deliverSiteSmtpMessage(toSmtp(p),m),provider:id};
}
export async function testEmailProfile(id:ProviderId,recipient:string) {
  const {state,raw}=await readState();
  const p=state.profiles[id];
  if(!p || (p.transport!=="resend-api" && !p.verified)) throw invalid("Verify this saved connection first.");
  if(p.transport==="resend-api" && !ready(p)) throw invalid("Complete the sender and API key first.");
  const m=await send(id,p,{recipient,subject:"ContentFlow email delivery test",text:"ContentFlow sent this test to the signed-in administrator. No site data is included.",idempotencyKey:"contentflow-test-"+randomUUID()});
  if(m.status!=="accepted") throw new EmailProfileError(422,"The test was not confirmed accepted. Check your sender address and provider permissions before retrying.");
  p.testAccepted=true;
  p.verified=true;
  await writeState(raw,state);
  return {testAccepted:true};
}
export async function activateEmailProfile(id:ProviderId) {
  const {state,raw}=await readState();
  const p=state.profiles[id];
  if(!p?.verified||!p.testAccepted) throw invalid("Verify the connection and send a successful test first.");
  if(oauthId(id)) {
    const x=await getOAuthConnection(id);
    if(!x.connected||x.revision!==p.oauthRevision) throw invalid("Verify and test the current mailbox connection again.");
  } else if(!ready(p)) throw invalid("Complete the sender and credentials first.");
  state.active={id,profile:{...p}};
  await writeState(raw,state);
  return {active:true};
}
export async function deactivateEmailProfile(id:ProviderId) {
  const {state,raw}=await readState();
  if((await activeProfile(state))?.id!==id) throw invalid("This provider is not the active sender.");
  state.active=null;
  await writeState(raw,state);
  return {active:false};
}
export async function hasActiveSiteEmail(allowLegacy=true) {
  const {state}=await readState();
  if(!allowLegacy && state.active===undefined) return false;
  const a=await activeProfile(state);
  if(!a) return false;
  if(oauthId(a.id)) {
    const x=await getOAuthConnection(a.id);
    return x.connected&&x.revision===a.profile.oauthRevision;
  }
  return ready(a.profile);
}
export async function sendActiveSiteEmail(m:SiteEmail):Promise<SiteEmailResult> {
  const a=await activeProfile((await readState()).state);
  if(!a) return {status:"disabled"};
  return send(a.id,a.profile,m);
}
