import type { FastifyInstance, FastifyReply, FastifyRequest, HTTPMethods } from "fastify";
import { z } from "zod";
import { env } from "../config/env.js";
import { query } from "../db/pool.js";
import { storeDatabaseMedia } from "./database-media.js";
import { CloudinaryError } from "../utils/cloudinary-client.js";
import { scanUpload, UploadSecurityError, type UploadScanner } from "../utils/upload-security.js";
import { cmsApiPostContext, type CmsApiBridge } from "../utils/cms-api-bridge.js";
import { chargeKey, checkKey, cmsApiAudit, cmsApiIsHttps, hashText, permission, perMinute, type Permission } from "../utils/cms-api-keys.js";
import { cmsApiDocs } from "../utils/cms-api-docs.js";
import { sanitizeBlogHtml } from "../utils/sanitize.js";
import { readCustomSchema } from "../seo-schema.js";
import { canWritePostFields, hasPostField, postFieldOptions, projectPostResponse } from "../utils/cms-post-fields.js";

const maxId=2147483647;
const idNumber=z.number().int().min(1).max(maxId);
const paramId=z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(idNumber);
const imageUrl=z.string().trim().max(500).refine(v=>v.startsWith("/") ? !v.startsWith("//")&&!/[\\\u0000-\u0020]/.test(v) :
  /^https:\/\//i.test(v)&&URL.canParse(v)&&!new URL(v).username&&!new URL(v).password,"Use an HTTPS or site-relative URL.");
const postFields=z.object({
  title:z.string().trim().min(3).max(255),slug:z.string().regex(/^[a-z0-9-]{2,255}$/).optional(),
  content_html:z.string().min(1).max(600000),excerpt:z.string().max(1000).optional(),
  author_id:idNumber.nullable().optional(),category_id:idNumber.nullable().optional(),
  tag_ids:z.array(idNumber).max(50).optional(),
  featured_media_id:idNumber.optional(),featured_image:imageUrl.optional(),
  is_featured:z.boolean().optional(),is_editors_pick:z.boolean().optional(),is_trending:z.boolean().optional(),
  post_format:z.enum(postFieldOptions("post_format").options).optional(),
  reading_time:z.number().int().min(1).max(120).optional(),show_toc:z.boolean().optional(),comments_enabled:z.boolean().optional(),
  meta_title:z.string().max(255).optional(),meta_description:z.string().max(500).optional(),
  canonical_url:z.union([z.literal(""),imageUrl]).optional(),focus_keyword:z.string().max(160).optional(),
  secondary_keywords:z.string().max(500).optional(),robots_meta:z.enum(postFieldOptions("robots_meta").options).optional(),
  og_title:z.string().max(255).optional(),og_description:z.string().max(500).optional(),
  og_image:z.union([z.literal(""),imageUrl]).optional(),og_media_id:idNumber.optional(),
  twitter_card:z.enum(postFieldOptions("twitter_card").options).optional(),
  schema_type:z.enum(postFieldOptions("schema_type").options).optional(),
  custom_schema_json:z.string().max(20000).refine(value => !value.trim() || !!readCustomSchema(value)).optional(),
  faqs:z.array(z.object({question:z.string().min(3).max(300),answer:z.string().min(3).max(2000)}).strict()).max(25).optional()
}).strict();
const patchFields=postFields.partial();
const pageFields=z.object({
  page:z.string().regex(/^[1-9]\d{0,4}$/).transform(Number).pipe(z.number().max(10000)).optional(),
  limit:z.string().regex(/^[1-9]\d?$/).transform(Number).pipe(z.number().max(50)).optional()
}).strict();
const postQuery=pageFields.extend({
  search:z.string().trim().max(200).optional(),
  category_id:paramId.optional(),
  status:z.enum(["all","published","draft","pending","scheduled","archived","trash"]).optional(),
  date:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  sort:z.enum(["title","author","date"]).optional(),dir:z.enum(["asc","desc"]).optional()
});
const iso=z.iso.datetime({offset:true});
const empty=z.object({}).strict();
const upload=z.object({
  filename:z.string().regex(/^[\w .-]{1,180}$/).refine(v=>!v.startsWith(".")),
  folder:z.string().max(100).optional(),title:z.string().max(255).optional(),alt_text:z.string().max(255).optional(),
  description:z.string().max(1000).optional(),caption:z.string().max(500).optional(),
  mime:z.enum(["image/png","image/jpeg","image/gif","image/webp"]),data:z.string().min(4).max(983040)
}).strict();
const statusName:Record<number,string>={
  400:"INVALID_REQUEST",401:"INVALID_KEY",403:"PERMISSION_DENIED",404:"NOT_FOUND",
  409:"CONFLICT",413:"BODY_TOO_LARGE",415:"UNSUPPORTED_CONTENT_TYPE",429:"RATE_LIMIT",500:"INTERNAL_ERROR",503:"UNAVAILABLE"
};
const err=(reply:FastifyReply,status:number,error:string,code=statusName[status]??"REQUEST_ERROR")=>reply.code(status).send({error,code});
type Key=NonNullable<Awaited<ReturnType<typeof checkKey>>>;
type Context={key?:Key; start:number; idempotency?:string};
const contexts=new WeakMap<FastifyRequest,Context>();
const scopes=(req:FastifyRequest)=>contexts.get(req)?.key?.permissions??[];
const getsId=(req:FastifyRequest)=>paramId.safeParse((req.params as {id:string}).id).data;
const canonicalHash=(input:object)=>hashText(JSON.stringify(input,(_k,v:unknown)=>v&&typeof v==="object"&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v));

function validRaster(bytes:Buffer,mime:string) {
  if(bytes.length<12||bytes.length>720*1024) return false;
  switch(mime){
    case "image/png":{
      if(bytes.length<45||!bytes.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex"))||bytes.readUInt32BE(8)!==13||bytes.toString("ascii",12,16)!=="IHDR")return false;
      const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20);
      if(!w||!h||w*h>25_000_000)return false;
      let offset=8, data=false;
      while(offset+12<=bytes.length){
        const length=bytes.readUInt32BE(offset);
        if(length>bytes.length-offset-12)return false;
        const kind=bytes.toString("ascii",offset+4,offset+8);
        if(!/^[a-zA-Z]{4}$/.test(kind))return false;
        offset+=length+12;
        if(kind==="IDAT")data=true;
        if(kind==="IEND")return data&&length===0&&offset===bytes.length;
      }
      return false;
    }
    case "image/jpeg":return bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes[bytes.length-2]===255&&bytes[bytes.length-1]===217;
    case "image/gif":{
      const w=bytes.readUInt16LE(6),h=bytes.readUInt16LE(8);
      return /^(GIF87a|GIF89a)$/.test(bytes.toString("ascii",0,6))&&w>0&&h>0&&w*h<=25_000_000&&bytes.at(-1)===59;
    }
    case "image/webp":return bytes.length>=20&&bytes.toString("ascii",0,4)==="RIFF"&&bytes.toString("ascii",8,12)==="WEBP"&&bytes.readUInt32LE(4)===bytes.length-8&&/^VP8[ LX]$/.test(bytes.toString("ascii",12,16));
    default:return false;
  }
}

async function validateLinks(input:z.infer<typeof patchFields>) {
  const {featured_media_id,og_media_id,tag_ids,...data}=input;
  if(og_media_id!==undefined){
    if(data.og_image!==undefined)return {error:"Send either og_media_id or og_image, not both."} as const;
    const media=(await query<{url:string}>("SELECT url FROM media WHERE id=$1 AND type='image'",[og_media_id])).rows[0];
    if(!media)return {error:"Social sharing media must be an existing image."} as const;
    data.og_image=media.url;
  }
  if(featured_media_id!==undefined&&data.featured_image!==undefined)
    return {error:"Send either featured_media_id or featured_image, not both."} as const;
  if(featured_media_id!==undefined){
    const media=(await query<{url:string}>("SELECT url FROM media WHERE id=$1 AND type='image'",[featured_media_id])).rows[0];
    if(!media)return {error:"Featured media must be an existing image."} as const;
    data.featured_image=media.url;
  }
  if(data.author_id!=null&&!(await query("SELECT 1 FROM users WHERE id=$1 AND status='active' AND role IN ('admin','editor','author','contributor')",[data.author_id])).rowCount)
    return {error:"Choose an existing active CMS author."} as const;
  if(data.category_id!=null&&!(await query("SELECT 1 FROM categories WHERE id=$1",[data.category_id])).rowCount)
    return {error:"Category does not exist."} as const;
  if(data.content_html!==undefined&&!sanitizeBlogHtml(data.content_html).trim())
    return {error:"Content must contain valid CMS HTML."} as const;
  const tags=tag_ids===undefined?undefined:[...new Set(tag_ids)];
  if(tags?.length&&await query("SELECT id FROM tags WHERE id=ANY($1::int[])",[tags]).then(r=>r.rowCount)!==tags.length)
    return {error:"One or more tag IDs do not exist."} as const;
  return {data,tags};
}

export async function cmsApiExternalRoutes(app:FastifyInstance,{bridge,scanner=scanUpload}:{bridge:CmsApiBridge;scanner?:UploadScanner}) {
  app.addHook("onRequest",async(req,reply)=>{
    const context:Context={start:performance.now()};
    contexts.set(req,context);
    reply.header("Cache-Control","private, no-store");
    if(!cmsApiIsHttps(req))return err(reply,403,"HTTPS is required.");
    const key=await checkKey(req.headers.authorization);
    if(!key){
      reply.header("WWW-Authenticate",'Bearer realm="CMS API"');
      return err(reply,401,"API key is invalid, expired or revoked.");
    }
    context.key=key;
    if(!await chargeKey(key.id,key.secret_hash,key.permissions)){
      const current=await checkKey(req.headers.authorization);
      if(!current)return err(reply,401,"API key is invalid, expired or revoked.");
      if(current.permissions.join(",")!==key.permissions.join(","))return err(reply,409,"Key permissions changed. Retry the request.");
      reply.header("Retry-After",String(60-new Date().getUTCSeconds())).header("X-RateLimit-Limit",String(perMinute));
      return err(reply,429,"API key rate limit exceeded.");
    }
    req.authUser={sub:String(key.user_id),name:key.name,email:key.email,role:key.role};
  });
  app.setErrorHandler((error,req,reply)=>{
    if(error && typeof error==="object" && "code" in error && (error.code==="23505"||error.code==="23503"||error.code==="23514"))
      return err(reply,409,"A conflicting slug or referenced record prevented this change.");
    const http = error && typeof error === "object" && "statusCode" in error ? error.statusCode : undefined;
    const status=typeof http==="number" && http>=400 && http<500 ? http : 500;
    if(status===500)req.log.warn("CMS API operation failed");
    return err(reply,status,status===500?"The CMS operation could not be completed.":"The request could not be accepted.");
  });
  app.addHook("onSend",async(req,reply,payload)=>{
    const info=contexts.get(req);
    if(info?.key){
      if(reply.statusCode>=200&&reply.statusCode<300&&typeof payload==="string"&&
        /^\/api\/v1\/posts(?:\/|$)/.test(req.routeOptions.url??"")){
        payload=JSON.stringify(projectPostResponse(JSON.parse(payload),info.key.permissions,req.method!=="GET"));
      }
      if(info.idempotency){
        if(reply.statusCode===201&&typeof payload==="string"){
          await query("UPDATE cms_api_idempotency SET response=$3::jsonb WHERE key_id=$1 AND request_key=$2",
            [info.key.id,info.idempotency,payload]).catch(()=>req.log.warn("CMS API idempotency receipt could not be recorded"));
        }else if(reply.statusCode>=400&&reply.statusCode<500){
          await query("DELETE FROM cms_api_idempotency WHERE key_id=$1 AND request_key=$2 AND response IS NULL",
            [info.key.id,info.idempotency]).catch(()=>req.log.warn("CMS API idempotency reservation could not be cleared"));
        }
      }
      await cmsApiAudit(info.key.id,"cms_api_key.request",info.key.user_id,{
        method:req.method,endpoint:req.routeOptions.url??"/api/v1",
        status_code:reply.statusCode,duration_ms:Math.max(0,Math.round(performance.now()-info.start)),
        error_summary:reply.statusCode>=400?(statusName[reply.statusCode]??"REQUEST_ERROR"):null
      }).catch(()=>req.log.warn("CMS API activity could not be recorded"));
    }
    if(reply.statusCode>=400&&typeof payload==="string"){
      try {
        const value=JSON.parse(payload) as {error?:string;code?:string};
        if(!value.code)return JSON.stringify({error:typeof value.error==="string"?value.error:"Request could not be accepted.",code:statusName[reply.statusCode]??"REQUEST_ERROR"});
      }catch {/* Keep valid Fastify errors. */}
    }
    return payload;
  });
  const route=(method:HTTPMethods,url:string,grant:Permission|null,handler:(req:FastifyRequest,reply:FastifyReply)=>unknown,bodyLimit=65536)=>{
    app.route({method,url:"/api/v1"+url,bodyLimit,handler:async(req,reply)=>{
      if(grant&&!scopes(req).includes(grant))return err(reply,403,"Required permission: "+grant+".");
      return handler(req,reply);
    }});
  };
  route("GET","/docs",null,(_req,reply)=>reply.send(cmsApiDocs()));
  route("POST","/connection",null,(req,reply)=>{
    const parsed=z.object({permission:permission.optional()}).strict().safeParse(req.body??{});
    if(!parsed.success)return err(reply,400,"Invalid connection test.");
    if(parsed.data.permission&&!scopes(req).includes(parsed.data.permission))return err(reply,403,"The key lacks the selected permission.");
    return reply.send({ok:true,permissions:scopes(req)});
  });
  route("GET","/posts","posts:read",(req,reply)=>{
    const parsed=postQuery.safeParse(req.query);
    if(!parsed.success)return err(reply,400,"Invalid post filters or pagination.");
    const {search,category_id,date,status,sort,dir}=parsed.data;
    const read=(key:string)=>hasPostField(scopes(req),"read",key);
    if((search&&(!read("title")||!read("slug"))) || (category_id&&!read("category_id")) ||
      (status&&status!=="all"&&!read("status")) || (date&&(!read("published_at")||!read("created_at"))) ||
      (sort==="title"&&!read("title")) || (sort==="author"&&!read("author_id")) ||
      ((sort==="date"||(!sort&&dir))&&(!read("published_at")||!read("updated_at"))))
      return err(reply,403,"Reading the selected fields is required for these filters or sorting.");
    if(!sort&&(!read("published_at")||!read("updated_at")))
      req.query={...req.query as object,sort:"id"};
    return bridge.run("GET /api/admin/posts",req,reply);
  });
  route("GET","/posts/:id","posts:read",(req,reply)=>{
    if(!getsId(req))return err(reply,400,"Invalid post ID.");
    return bridge.run("GET /api/admin/posts/:id",req,reply);
  });
  route("POST","/posts","posts:create",async(req,reply)=>{
    const parsed=postFields.safeParse(req.body);
    if(!parsed.success)
      return err(reply,400,"Enter a valid draft title, content and fields.");
    if(!canWritePostFields(scopes(req),parsed.data))return err(reply,403,"One or more selected fields cannot be written by this key.");
    const idempotency=req.headers["idempotency-key"];
    if(idempotency!==undefined&&(typeof idempotency!=="string"||!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotency)))
      return err(reply,400,"Idempotency-Key must be 8 to 128 safe characters.");
    if(idempotency){
      const info=contexts.get(req)!,id=info.key!.id,k=hashText(idempotency),digest=canonicalHash(parsed.data);
      const inserted=await query("INSERT INTO cms_api_idempotency(key_id,request_key,body_hash) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING request_key",[id,k,digest]);
      if(!inserted.rowCount){
        const existing=(await query<{response:unknown;body_hash:string}>("SELECT body_hash,response FROM cms_api_idempotency WHERE key_id=$1 AND request_key=$2",[id,k])).rows[0];
        if(existing?.body_hash===digest&&existing.response)return reply.header("Idempotency-Replayed","true").code(201).send(existing.response);
        return err(reply,409,"This idempotency key already has a different or unresolved request.");
      }
      info.idempotency=k;
      if(Math.random()<0.02) await query("DELETE FROM cms_api_idempotency WHERE created_at<now()-interval '7 days' AND response IS NOT NULL").catch(()=>{});
    }
    const valid=await validateLinks(parsed.data);
    if("error" in valid)return err(reply,400,valid.error??"Invalid CMS fields.");
    cmsApiPostContext.set(req,{tagIds:valid.tags??[]});
    req.body={...valid.data,status:"draft",published_at:null};
    return bridge.run("POST /api/admin/posts",req,reply);
  },1_000_000);
  const update=async(req:FastifyRequest,reply:FastifyReply,mode:"edit"|"publish"|"unpublish"|"schedule"|"pending"|"archive"|"trash"|"restore")=>{
    const id=getsId(req);
    if(!id)return err(reply,400,"Invalid post ID.");
    let patch:z.infer<typeof patchFields>={};
    let date:string|null=null;
    if(mode==="edit"){
      const parsed=patchFields.safeParse(req.body);
      if(!parsed.success||!Object.keys(parsed.data).length)return err(reply,400,"Provide at least one allowed post field. Use the publishing endpoints for status changes.");
      if(!canWritePostFields(scopes(req),parsed.data))return err(reply,403,"One or more selected fields cannot be written by this key.");
      patch=parsed.data;
    }else if(mode==="schedule"){
      const parsed=z.object({published_at:iso}).strict().safeParse(req.body);
      if(!parsed.success||Date.parse(parsed.data.published_at)<=Date.now())return err(reply,400,"Provide a future ISO 8601 publication time with timezone.");
      if(!env.SCHEDULED_PUBLISHING_ENABLED&&env.NODE_ENV!=="test"){
        // On the hosted database the existing private database scheduler owns publication.
        const hostedScheduler=(process.env.CONTENTFLOW_NEON_DATABASE_URL !== undefined
          ? process.env.CONTENTFLOW_NEON_SCHEDULER_ENABLED==="true"
          : process.env.CONTENTFLOW_USE_HOSTED_DATABASE==="true") &&
          await query("SELECT 1 FROM contentflow_jobs.publisher_state WHERE singleton").then(r=>!!r.rowCount).catch(()=>false);
        if(!hostedScheduler)return err(reply,503,"Automatic scheduling is not enabled for this deployment.");
      }
      date=parsed.data.published_at;
    }else if(!empty.safeParse(req.body??{}).success)return err(reply,400,"This publishing action does not accept fields.");
    const current=(await query("SELECT p.*,p.updated_at::text AS cms_api_revision FROM posts p WHERE p.id=$1",[id])).rows[0];
    if(!current)return err(reply,404,"Post not found.");
    if(current.status==="trash"&&mode!=="restore")return err(reply,409,"Restore this post before changing it.");
    if(mode==="restore"&&current.status!=="trash")return err(reply,409,"Only a trashed post can be restored.");
    const live=["published","scheduled"].includes(current.status);
    if(mode==="edit"&&live&&!scopes(req).some(p=>p==="posts:update-live"||p==="posts:publish"))
      return err(reply,403,"Editing a published or scheduled post requires permission to edit live posts.");
    if(live&&["pending","archive","trash"].includes(mode)&&!scopes(req).includes("posts:publish"))
      return err(reply,403,"Changing the workflow of a live post also requires publishing permission.");
    if(mode==="unpublish"&&current.status!=="published")return err(reply,409,"Only a published post can be unpublished.");
    if(mode==="schedule"&&current.status==="published")return err(reply,409,"Unpublish this post before scheduling it.");
    if(mode==="publish"&&current.status==="published")return reply.send({post:{id,slug:current.slug,status:"published",published_at:current.published_at}});
    if(mode==="publish")date=new Date().toISOString();
    const valid=await validateLinks(patch);
    if("error" in valid)return err(reply,400,valid.error??"Invalid CMS fields.");
    const status=mode==="publish"?"published":mode==="unpublish"||mode==="restore"?"draft":mode==="schedule"?"scheduled":mode==="pending"?"pending":mode==="archive"?"archived":mode==="trash"?"trash":current.status;
    const clearPublication=["unpublish","restore","pending","archive","trash"].includes(mode);
    if(!clearPublication)date??=current.published_at==null?null:new Date(current.published_at).toISOString();
    const {cms_api_revision, ...post}=current;
    const body={...post,...valid.data,status,published_at:date,tags:[]};
    if((mode==="publish"||mode==="schedule")&&!sanitizeBlogHtml(String(body.content_html??"")).trim())
      return err(reply,400,"The post needs valid CMS content before publication.");
    cmsApiPostContext.set(req,{tagIds:valid.tags,expectedRevision:String(cms_api_revision),clearPublication,normalizeContent:patch.content_html!==undefined});
    req.body=body;
    return bridge.run("PUT /api/admin/posts/:id",req,reply);
  };
  route("PATCH","/posts/:id","posts:update",(req,reply)=>update(req,reply,"edit"),1_000_000);
  for(const action of ["publish","unpublish","schedule"] as const)route("POST","/posts/:id/"+action,"posts:publish",(req,reply)=>update(req,reply,action));
  for(const action of ["pending","archive","trash","restore"] as const)
    route("POST","/posts/:id/"+action,"posts:workflow",(req,reply)=>update(req,reply,action));
  route("GET","/authors","authors:read",async(req,reply)=>{
    const parsed=pageFields.safeParse(req.query);
    if(!parsed.success)return err(reply,400,"Invalid pagination.");
    const {page=1,limit=20}=parsed.data;
    const rows=await query("SELECT id,name FROM users WHERE status='active' AND role IN ('admin','editor','author','contributor') ORDER BY name,id LIMIT $1 OFFSET $2",[limit,(page-1)*limit]);
    return reply.send({items:rows.rows,page,limit});
  });
  route("DELETE","/posts/:id","posts:delete",async(req,reply)=>{
    const id=getsId(req);
    if(!id)return err(reply,400,"Invalid post ID.");
    if(!empty.safeParse(req.body??{}).success)return err(reply,400,"Delete does not accept fields.");
    if(!(await query("SELECT 1 FROM posts WHERE id=$1",[id])).rowCount)return err(reply,404,"Post not found.");
    return bridge.run("DELETE /api/admin/posts/:id",req,reply);
  });
  for(const taxonomy of ["categories","tags"] as const){
    const singular=taxonomy==="categories"?"category":"tag";
    const readGrant=taxonomy==="categories"?"categories:read":"tags:read";
    const manageGrant=taxonomy==="categories"?"categories:manage":"tags:manage";
    route("GET","/"+taxonomy,readGrant,async(req,reply)=>{
      const parsed=pageFields.safeParse(req.query);
      if(!parsed.success)return err(reply,400,"Invalid pagination.");
      const page=parsed.data.page??1,limit=parsed.data.limit??20;
      // Same record fields and ordering as the existing public taxonomy handlers, bounded for integrations.
      const [items,total]=await Promise.all([
        taxonomy==="categories" ? query("SELECT c.id,c.name,c.slug,c.description,c.parent_id,c.image_url,c.meta_title,c.meta_description,p.name AS parent_name FROM categories c LEFT JOIN categories p ON p.id=c.parent_id ORDER BY c.name,c.id LIMIT $1 OFFSET $2",[limit,(page-1)*limit])
          : query("SELECT id,name,slug,description,meta_title,meta_description FROM tags ORDER BY name,id LIMIT $1 OFFSET $2",[limit,(page-1)*limit]),
        taxonomy==="categories"?query("SELECT count(*)::int AS total FROM categories"):query("SELECT count(*)::int AS total FROM tags")
      ]);
      return reply.send({items:items.rows,total:total.rows[0]?.total??0,page,limit});
    });
    route("GET","/"+taxonomy+"/:id",readGrant,async(req,reply)=>{
      const id=getsId(req);if(!id)return err(reply,400,"Invalid ID.");
      const result=taxonomy==="categories" ? await query("SELECT id,name,slug,description,parent_id,image_url,meta_title,meta_description FROM categories WHERE id=$1",[id])
        :await query("SELECT id,name,slug,description,meta_title,meta_description FROM tags WHERE id=$1",[id]);
      return result.rows[0]?reply.send({[singular]:result.rows[0]}):err(reply,404,"Record not found.");
    });
    for(const method of ["POST","PUT"] as const)route(method,"/"+taxonomy+(method==="PUT"?"/:id":""),manageGrant,(req,reply)=>{
      if(method==="PUT"&&!getsId(req))return err(reply,400,"Invalid ID.");
      const allowed=z.object({name:z.string().trim().min(2).max(100),slug:z.string().regex(/^[a-z0-9-]{2,120}$/).optional(),description:z.string().max(500).optional(),
        meta_title:z.string().max(255).optional(),meta_description:z.string().max(500).optional()}).strict();
      const schema=taxonomy==="categories"?allowed.extend({parent_id:idNumber.nullable().optional(),image_url:z.union([z.literal(""),imageUrl]).optional()}):allowed;
      const parsed=schema.safeParse(req.body);
      if(!parsed.success||!parsed.data.slug&&!/[a-z0-9]/i.test(parsed.data.name))return err(reply,400,"Invalid taxonomy record.");
      req.body=parsed.data;
      return bridge.run(method+" /api/admin/"+taxonomy+(method==="PUT"?"/:id":""),req,reply);
    },8192);
  }
  route("GET","/media/:id","media:read",async(req,reply)=>{
    const id=getsId(req);if(!id)return err(reply,400,"Invalid media ID.");
    const media=(await query("SELECT id,name,type,folder,size,url,alt_text,title,description,caption,width,height,created_at FROM media WHERE id=$1",[id])).rows[0];
    return media?reply.send({media}):err(reply,404,"Media not found.");
  });
  route("POST","/media","media:upload",async(req,reply)=>{
    const parsed=upload.safeParse(req.body);
    if(!parsed.success)return err(reply,400,"Provide a supported raster image, filename and base64 data.");
    const {data,mime,...details}=parsed.data;
    const bytes=Buffer.from(data,"base64");
    const expected:Record<string,RegExp>={"image/png":/\.png$/i,"image/jpeg":/\.jpe?g$/i,"image/gif":/\.gif$/i,"image/webp":/\.webp$/i};
    if(bytes.toString("base64")!==data||!expected[mime]!.test(details.filename)||!validRaster(bytes,mime))
      return err(reply,400,"File encoding, extension or contents do not match a supported image.");
    try {
      const media=await storeDatabaseMedia({...details,folder:details.folder??"Uploads",title:details.title??"",alt_text:details.alt_text??"",description:details.description??"",caption:details.caption??""},mime,bytes,req.authUser!.sub,scanner);
      return reply.code(201).send({media});
    }catch(error){if(error instanceof UploadSecurityError || error instanceof CloudinaryError)return err(reply,error.status,error.message);throw error;}
  },1_000_000);
}
