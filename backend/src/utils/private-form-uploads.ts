import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { PoolClient } from "pg";
import { z } from "zod";
import { pool, query } from "../db/pool.js";
import { env } from "../config/env.js";
import { rateLimitClientKey } from "../plugins/auth-rate-limits.js";
import { canonicalMime, expectedExtension, scanUpload, verifyUpload, UploadSecurityError, uploadMaxBytes, type UploadScanner, type VerifiedUpload } from "./upload-security.js";

export const privateFormPrefix = "/api/admin/forms/files/";
const ownerQuota = 50 * 1024 * 1024;
const globalQuota = 250 * 1024 * 1024;
const pendingQuota = 25 * 1024 * 1024;
const globalPendingQuota = 50 * 1024 * 1024;
const fileId = z.uuid();
const fieldName = z.string().min(1).max(120).regex(/^[^\u0000-\u001f\u007f]+$/);
const detailsSchema=z.strictObject({kind:z.literal("form-attachment"),slug:z.string().min(1).max(255),field_name:fieldName,filename:z.string().min(1).max(200)});
const grantSchema = z.strictObject({id:fileId,owner:z.string().regex(/^[a-f0-9]{64}$/),scope:z.string().max(400),filename:z.string().max(200),mime:z.string().max(100),size:z.number().int().positive().max(uploadMaxBytes),expiry:z.number().int()});
type Grant=z.infer<typeof grantSchema>;
type UploadDescriptor={field_name:string;file_name:string;mime_type:string;file_size:number;file_url:string;upload_ticket?:string};
type Policy={type:string;validation:{file_types?:string;max_file_size_mb?:number}|null};

export function formOwner(req: Pick<FastifyRequest,"headers"|"ip">) {
  return createHmac("sha256",env.SESSION_SECRET).update("cf-form-owner:"+rateLimitClientKey(req)).digest("hex");
}
const scope=(slug:string,field:string)=>slug+":"+field;
const sessionOwner=(owner:string)=>"form:"+owner;
const invalid=()=>new UploadSecurityError(400,"Attachment could not be verified. Upload it again.");
const busy=()=>new UploadSecurityError(429,"Upload storage quota or concurrent upload limit exceeded.");

export function allowedFormFile(policy:Policy, filename:string,mime:string,size:number):boolean {
  const ext=expectedExtension(filename,mime);
  const type=canonicalMime(mime);
  if(!ext||!Number.isInteger(size)||size<1||!["file","multifile","image"].includes(policy.type)||
    type.startsWith("audio/")||type.startsWith("video/")||policy.type==="image"&&!type.startsWith("image/"))return false;
  const requested=Number(policy.validation?.max_file_size_mb);
  const limit=Number.isFinite(requested)&&requested>0?Math.min(10,requested):5;
  if(size>limit*1024*1024)return false;
  const rules=policy.validation?.file_types?.split(",").map(v=>v.trim().toLowerCase()).filter(Boolean)??[];
  return !rules.length||rules.some(rule=>rule==="."+ext||rule===type||rule.endsWith("/*")&&type.startsWith(rule.slice(0,-1)));
}
async function fieldPolicy(slug:string,field:string):Promise<Policy>{
  const {rows:[policy]}=await query<Policy>(
    "SELECT ff.type,ff.validation FROM form_fields ff JOIN forms f ON f.id=ff.form_id WHERE f.slug=$1 AND f.status='published' AND ff.name=$2 AND ff.type IN ('file','multifile','image') AND ff.visible AND NOT ff.disabled AND NOT ff.readonly LIMIT 1",
    [slug,field]);
  if(!policy)throw new UploadSecurityError(400,"Upload field is not available.");
  return policy;
}
function sign(grant:Grant){const body=Buffer.from(JSON.stringify(grant)).toString("base64url");return body+"."+createHmac("sha256",env.SESSION_SECRET).update("cf-private-form:"+body).digest("base64url");}
function pathname(g:Grant){const ext=expectedExtension(g.filename,g.mime);if(!ext)throw invalid();return privateFormPrefix+g.id+"."+ext;}
export function validatedFormGrant(owner:string,slug:string,file:UploadDescriptor):Grant|null{
  try{
    const ticket=file.upload_ticket;
    if(!ticket||ticket.length>2000)return null;
    const [body,sig,extra]=ticket.split(".");
    if(!body||!sig||extra||sig.length!==43)return null;
    const expected=createHmac("sha256",env.SESSION_SECRET).update("cf-private-form:"+body).digest("base64url");
    if(Buffer.byteLength(sig)!==expected.length||!timingSafeEqual(Buffer.from(sig),Buffer.from(expected)))return null;
    const parsed=grantSchema.safeParse(JSON.parse(Buffer.from(body,"base64url").toString("utf8")));
    if(!parsed.success)return null;
    const g=parsed.data;
    return g.expiry>Date.now()&&g.owner===owner&&g.scope===scope(slug,file.field_name)&&g.filename===file.file_name&&g.mime===file.mime_type&&g.size===file.file_size&&pathname(g)===file.file_url?g:null;
  }catch{return null;}
}
async function quota(client:PoolClient,owner:string,incoming:number,ignore?:string){
  // Global lock serializes storage reservations across scaled instances.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",["cf-form-upload-quota"]);
  // Expire only unsubmitted, server-created quarantine records. Submitted data is never purged here.
  await client.query("DELETE FROM media_upload_sessions WHERE id IN (SELECT id FROM media_upload_sessions WHERE owner_id LIKE 'form:%' AND expires_at<NOW() FOR UPDATE SKIP LOCKED)");
  await client.query("DELETE FROM form_private_uploads WHERE id IN (SELECT id FROM form_private_uploads WHERE submission_id IS NULL AND expires_at<NOW() LIMIT 100 FOR UPDATE SKIP LOCKED)");
  const {rows:[q]}=await client.query<{owner_stored:string;global_stored:string;owner_pending:string;global_pending:string;sessions:string;owner_files:string;global_files:string}>(
    "SELECT COALESCE((SELECT sum(octet_length(content)) FROM form_private_uploads WHERE owner_hash=$1),0) AS owner_stored,"+
    "COALESCE((SELECT sum(octet_length(content)) FROM form_private_uploads),0) AS global_stored,"+
    "COALESCE((SELECT sum(expected_size) FROM media_upload_sessions WHERE owner_id=$2 AND ($3::uuid IS NULL OR id<>$3)),0) AS owner_pending,"+
    "COALESCE((SELECT sum(expected_size) FROM media_upload_sessions WHERE owner_id LIKE 'form:%' AND ($3::uuid IS NULL OR id<>$3)),0) AS global_pending,"+
    "(SELECT count(*) FROM media_upload_sessions WHERE owner_id=$2 AND ($3::uuid IS NULL OR id<>$3)) AS sessions,"+
    "(SELECT count(*) FROM form_private_uploads WHERE owner_hash=$1) AS owner_files,(SELECT count(*) FROM form_private_uploads) AS global_files",
    [owner,sessionOwner(owner),ignore??null]);
  if(!q||Number(q.owner_stored)+Number(q.owner_pending)+incoming>ownerQuota||Number(q.global_stored)+Number(q.global_pending)+incoming>globalQuota||
      Number(q.owner_pending)+incoming>pendingQuota||Number(q.global_pending)+incoming>globalPendingQuota||Number(q.sessions)>=3||Number(q.owner_files)>=500||Number(q.global_files)>=10000)throw busy();
}
async function saveVerified(client:PoolClient,owner:string,slug:string,field:string,result:VerifiedUpload){
  const grant={id:randomUUID(),owner,scope:scope(slug,field),filename:result.filename,mime:result.mime,size:result.bytes.length,expiry:Date.now()+24*60*60_000};
  await client.query("INSERT INTO form_private_uploads(id,owner_hash,scope,file_name,mime_type,content) VALUES($1,$2,$3,$4,$5,$6)",[grant.id,owner,grant.scope,grant.filename,grant.mime,result.bytes]);
  return {file_name:grant.filename,mime_type:grant.mime,file_size:grant.size,file_url:pathname(grant),upload_ticket:sign(grant)};
}

export async function startPrivateFormUpload(owner:string,slug:string,field:string,filename:string,mime:string,size:number){
  const policy=await fieldPolicy(slug,field);
  if(!allowedFormFile(policy,filename,mime,size))throw invalid();
  const client=await pool.connect();
  try{await client.query("BEGIN");await quota(client,owner,size);
    const id=randomUUID();const details={kind:"form-attachment",slug,field_name:field,filename};
    await client.query("INSERT INTO media_upload_sessions(id,owner_id,mime_type,expected_size,details) VALUES($1,$2,$3,$4,$5)",[id,sessionOwner(owner),mime,size,JSON.stringify(details)]);
    await client.query("COMMIT");return {id};
  }catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();}
}

export async function finishPrivateFormChunk(owner:string,slug:string,id:string,offset:number,bytes:Buffer,scanner:UploadScanner=scanUpload){
  if(!fileId.safeParse(id).success||!bytes.length||bytes.length>1024*1024)throw invalid();
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    const {rows:[session]}=await client.query<{content:Buffer;expected_size:number;mime_type:string;details:unknown}>(
      "SELECT content,expected_size,mime_type,details FROM media_upload_sessions WHERE id=$1 AND owner_id=$2 AND expires_at>NOW() FOR UPDATE",[id,sessionOwner(owner)]);
    if(!session)throw invalid();
    const parsed=detailsSchema.safeParse(session.details);
    if(!parsed.success||parsed.data.slug!==slug)throw invalid();
    const d=parsed.data;
    const retry=session.content.length===session.expected_size&&offset+bytes.length===session.expected_size&&session.content.subarray(offset).equals(bytes);
    if(!retry&&(offset!==session.content.length||offset+bytes.length>session.expected_size))throw invalid();
    const content=retry?session.content:Buffer.concat([session.content,bytes]);
    if(content.length<session.expected_size){
      await client.query("UPDATE media_upload_sessions SET content=$2 WHERE id=$1",[id,content]);await client.query("COMMIT");return{received:content.length};
    }
    let result:VerifiedUpload;
    try{
      const policy=await fieldPolicy(slug,d.field_name);
      if(!allowedFormFile(policy,d.filename,session.mime_type,content.length))throw invalid();
      result=await verifyUpload(d.filename,session.mime_type,content,scanner);
      if(!allowedFormFile(policy,result.filename,result.mime,result.bytes.length))throw invalid();
    }catch(error){
      if(!(error instanceof UploadSecurityError))throw error;
      if(error.status===503||error.status===429)await client.query("UPDATE media_upload_sessions SET content=$2 WHERE id=$1",[id,content]);
      else await client.query("DELETE FROM media_upload_sessions WHERE id=$1",[id]);
      await client.query("COMMIT");
      return {error:error.message,statusCode:error.status};
    }
    await quota(client,owner,result.bytes.length,id);
    const upload=await saveVerified(client,owner,slug,d.field_name,result);
    await client.query("DELETE FROM media_upload_sessions WHERE id=$1",[id]);await client.query("COMMIT");
    return {received:content.length,upload};
  }catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();}
}

export async function storeLegacyFormUpload(owner:string,slug:string,field:string,filename:string,mime:string,bytes:Buffer,scanner:UploadScanner=scanUpload){
  const policy=await fieldPolicy(slug,field);
  if(!allowedFormFile(policy,filename,mime,bytes.length))throw invalid();
  const result=await verifyUpload(filename,mime,bytes,scanner);
  if(!allowedFormFile(policy,result.filename,result.mime,result.bytes.length))throw invalid();
  const client=await pool.connect();
  try{await client.query("BEGIN");await quota(client,owner,result.bytes.length);const upload=await saveVerified(client,owner,slug,field,result);
    await client.query("COMMIT");return upload;
  }catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();}
}

export async function claimFormUpload(client:PoolClient,grant:Grant,submissionId:number){
  const result=await client.query("UPDATE form_private_uploads SET submission_id=$1 WHERE id=$2 AND owner_hash=$3 AND scope=$4 AND file_name=$5 AND mime_type=$6 AND octet_length(content)=$7 AND submission_id IS NULL AND expires_at>NOW() RETURNING id",[submissionId,grant.id,grant.owner,grant.scope,grant.filename,grant.mime,grant.size]);
  if(!result.rowCount)throw invalid();
}
export async function getPrivateFormUpload(name:string){
  const id=name.split(".")[0];
  if(!fileId.safeParse(id).success||!/^([a-f0-9-]{36})\.[a-z0-9]{1,6}$/.test(name))return null;
  return (await query<{content:Buffer;file_name:string;mime_type:string}>(
    "SELECT u.content,u.file_name,u.mime_type FROM form_private_uploads u JOIN form_submission_files f ON f.submission_id=u.submission_id AND f.file_url=$2 WHERE u.id=$1 AND u.submission_id IS NOT NULL",[id,privateFormPrefix+name])).rows[0]??null;
}
