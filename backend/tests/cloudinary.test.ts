import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import sharp from "sharp";
import { pool } from "../src/db/pool.js";
import { signAccessToken,decryptSecret } from "../src/utils/crypto.js";
import { cloudinaryRoutes } from "../src/routes/cloudinary.js";
import { databaseMediaRoutes,storeDatabaseMedia } from "../src/routes/database-media.js";
import { localImagePath } from "../src/cloudinary-migration.js";
import { CloudinaryError, cloudinaryCredentials, probeCloudinary, uploadVerifiedImage, safeCloudinaryDelivery } from "../src/utils/cloudinary-client.js";

const credentials={cloudName:"fixture-cloud",apiKey:"fixture-key",apiSecret:"fixture-secret-only"};
const signature=(pid:string,version:number)=>createHash("sha1").update("public_id="+pid+"&version="+version+credentials.apiSecret).digest("hex");
const goodAuth="Basic "+Buffer.from(credentials.apiKey+":"+credentials.apiSecret).toString("base64");
function provider({failure=false,tampered=false,onUpload}: {failure?:boolean;tampered?:boolean;onUpload?:(id:string)=>void}={}):typeof fetch {
  return (async(url,init)=>{
    const target=String(url), headers=new Headers(init?.headers);
    if(target.endsWith("/ping")) return new Response(JSON.stringify({status:"ok"}),{status:headers.get("authorization")===goodAuth?200:401});
    if(target.endsWith("/image/upload")){
      assert.equal(headers.get("authorization"),goodAuth);
      assert.ok(!target.includes(credentials.apiSecret));
      const form=init?.body as FormData;
      const publicId=String(form.get("public_id"));assert.equal(form.get("overwrite"),"false");
      onUpload?.(publicId);
      if(failure)return new Response(credentials.apiSecret,{status:500});
      const version=1234567890;
      return Response.json({public_id:publicId,asset_id:"fixture-asset",version,resource_type:"image",type:"upload",format:"png",bytes:(form.get("file") as Blob).size,width:2,height:2,
        signature:tampered?"0".repeat(40):signature(publicId,version),secure_url:"https://res.cloudinary.com/"+credentials.cloudName+"/image/upload/v"+version+"/"+publicId+".png"});
    }
    if(target.startsWith("https://res.cloudinary.com/")){assert.equal(init?.method,"HEAD");assert.equal(headers.get("authorization"),null);return new Response(null,{status:200,headers:{"Content-Type":"image/png"}});}
    if(target.includes("/api/revalidate"))return Response.json({ok:true});
    throw new Error("Unexpected fixture network request: "+target);
  }) as typeof fetch;
}
const png=await sharp({create:{width:2,height:2,channels:4,background:"#123456"}}).png().toBuffer();
test("Cloudinary connection, invalid credentials, signed upload, URL/delivery validation and redacted errors",async()=>{
  await probeCloudinary(credentials,provider());
  await assert.rejects(()=>probeCloudinary({...credentials,apiSecret:"invalid-secret"},provider()),(e:unknown)=>e instanceof CloudinaryError&&e.status===400);
  const asset=await uploadVerifiedImage(credentials,png,"image/png","fixture.png","fixture-1",provider());
  assert.match(asset.public_id,/^contentflow\/fixture-1-/);assert.equal(asset.cloudName,credentials.cloudName);
  assert.ok(safeCloudinaryDelivery(asset.secure_url,asset.cloudName,asset.public_id,asset.version));
  assert.equal(safeCloudinaryDelivery(asset.secure_url+"/evil.png",asset.cloudName,asset.public_id,asset.version),false);
  assert.equal(safeCloudinaryDelivery(asset.secure_url.replace("res.cloudinary.com","attacker.invalid"),asset.cloudName,asset.public_id,asset.version),false);
  await assert.rejects(()=>uploadVerifiedImage(credentials,png,"image/png","fixture.png","fixture-1",provider({tampered:true})),CloudinaryError);
  await assert.rejects(()=>uploadVerifiedImage(credentials,png,"image/png","fixture.png","fixture-1",provider({failure:true})),(e:unknown)=>e instanceof CloudinaryError&&!e.message.includes(credentials.apiSecret));
});
test("legacy migration only accepts registered same-site image paths, not remote or traversal URLs",()=>{
  assert.deepEqual(localImagePath("/images/posts/example.png","https://cms.example"),{parts:["images","posts","example.png"],mime:"image/png"});
  for(const url of ["https://evil.example/images/image.png","/images/%2e%2e/uploads/x.png","/uploads/a%2fb.png","/images/x.svg","/private/secret.png","//evil.example/uploads/x.png"])assert.equal(localImagePath(url,"https://cms.example"),undefined,url);
});
test("admin routes and real upload/migration handlers with isolated mock persistence and provider",async()=>{
  type Row=Record<string,any>;
  let config:Row|undefined, job:Row|undefined, item:Row|undefined, nextId=1, uploads=0, fail=false;
  const media=new Map<number,Row>(), files=new Map<number,Row>();
  const result=(rows:Row[]=[],rowCount=rows.length)=>({rows,rowCount,command:"",oid:0,fields:[]});
  const db=async(sql:string,params:unknown[]=[])=>{
    const s=sql.replace(/\s+/g," ").trim(),p=params as any[];
    if(/^(BEGIN|COMMIT|ROLLBACK)$/.test(s)||s.includes("pg_advisory_xact_lock"))return result();
    if(s.includes("SELECT name, email, role FROM users"))return result([{name:"Fixture",email:"fixture@example.test",role:p[0]==="1"?"admin":"editor"}]);
    if(s.includes("to_regclass('public.cf_cloudinary_settings')"))return result([{name:"cf_cloudinary_settings"}]);
    if(s.startsWith("SELECT cloud_name, credentials_encrypted"))return result(config?[config]:[]);
    if(s.startsWith("INSERT INTO cf_cloudinary_settings")){config={cloud_name:p[0],credentials_encrypted:p[1],enabled:p[2],tested_at:new Date(),updated_at:new Date()};return result([],1);}
    if(s.startsWith("UPDATE cf_cloudinary_settings SET enabled=false")){config!.enabled=false;return result([],1);}
    if(s.includes("AS stored,")&&s.includes("media_upload_sessions"))return result([{stored:"0",pending:"0",sessions:"0",files:"0"}]);
    if(s.startsWith("INSERT INTO media (name, type")){const row={id:nextId++,name:p[0],type:p[1],folder:p[2],size:p[3],url:p[4],alt_text:p[5],title:p[6],description:p[7],caption:p[8],width:p[9],height:p[10],cloudinary_verified_at:null};media.set(row.id,row);return result([row]);}
    if(s.startsWith("INSERT INTO media_file_contents")){files.set(p[1],{id:p[0],mime_type:p[2],content:p[3],owner_id:p[4],scan_verified_at:new Date()});return result([],1);}
    if(s.startsWith("UPDATE media SET cloudinary_url=$2")){const m=media.get(p[0])!;Object.assign(m,{cloudinary_url:p[1],cloudinary_public_id:p[2],cloudinary_cloud_name:p[3],cloudinary_asset_id:p[4],cloudinary_version:p[5],cloudinary_sha256:p[6],cloudinary_verified_at:new Date()});return result([m]);}
    if(s.startsWith("SELECT m.cloudinary_url AS url")){const m=[...media.values()].find(m=>files.get(m.id)?.id===p[0]);return result(config?.enabled&&m?.cloudinary_url?[{url:m.cloudinary_url,cloud:m.cloudinary_cloud_name,public_id:m.cloudinary_public_id,version:m.cloudinary_version}]:[]);}
    if(s.startsWith("SELECT f.mime_type, f.content, m.name")){const m=[...media.values()].find(m=>files.get(m.id)?.id===p[0]);return result(m?[{...files.get(m.id),name:m.name}]:[]);}
    if(s.startsWith("SELECT j.id,j.cloud_name"))return result(job&&item&&["pending","processing"].includes(item.state)?[job]:[]);
    if(s.startsWith("INSERT INTO cf_cloudinary_migration_jobs")){job={id:p[0],cloud_name:p[1],created_by:p[2],created_at:new Date()};return result([],1);}
    if(s.startsWith("INSERT INTO cf_cloudinary_migration_items")&&s.includes("SELECT $1,id,url,name FROM media")){const m=[...media.values()].find(m=>!m.cloudinary_verified_at&&m.type==="image")!;item={media_id:m.id,source_url:m.url,name:m.name,state:"pending",attempts:0,backup_sha256:null};return result([],1);}
    if(s.startsWith("SELECT DISTINCT r.url"))return result();
    if(s.startsWith("SELECT id,cloud_name,created_at FROM cf_cloudinary_migration_jobs"))return result(job?[job]:[]);
    if(s.startsWith("SELECT state,count(*)"))return result(item?[{state:item.state,count:1}]:[]);
    if(s.startsWith("SELECT media_id,name,state,attempts,error,last_attempt_at"))return result(item&&item.state!=="pending"?[{...item,backed_up:!!item.backup_bytes}]:[]);
    if(s.startsWith("SELECT cloud_name,created_by FROM cf_cloudinary_migration_jobs"))return result(job?[job]:[]);
    if(s.startsWith("UPDATE cf_cloudinary_migration_items SET state='failed',error='Previous attempt"))return result();
    if(s.startsWith("SELECT 1 FROM cf_cloudinary_migration_items")&&s.includes("state='processing'")&&!s.includes("FOR UPDATE"))return result(item?.state==="processing"?[{}]:[]);
    if(s.startsWith("UPDATE cf_cloudinary_migration_items SET state='processing'")){if(item?.state!=="pending")return result();item.state="processing";item.attempts++;return result([item]);}
    if(s.startsWith("SELECT m.id,m.name,m.url,m.type,m.cloudinary_verified_at")){const m=media.get(p[0]);const f=files.get(p[0]);return result(m?[{...m,file_id:f?.id,mime_type:f?.mime_type,content:f?.content,owner_id:f?.owner_id,scan_verified_at:f?.scan_verified_at,metadata:m}]:[]);}
    if(s.startsWith("UPDATE cf_cloudinary_migration_items SET backup_bytes")){Object.assign(item!,{backup_bytes:item?.backup_bytes??p[3],backup_mime:p[4],backup_metadata:p[5],backup_sha256:p[6]});return result([],1);}
    if(s.startsWith("SELECT 1 FROM cf_cloudinary_migration_items")&&s.includes("FOR UPDATE"))return result([{}]);
    if(s.startsWith("UPDATE cf_cloudinary_migration_items SET state='succeeded'")){item!.state="succeeded";item!.error=null;return result([],1);}
    if(s.startsWith("UPDATE cf_cloudinary_migration_items SET state=$4")){item!.state=p[3];item!.error=p[4];return result([],1);}
    if(s.startsWith("SELECT cloud_name FROM cf_cloudinary_migration_jobs"))return result(job?[job]:[]);
    if(s.startsWith("UPDATE cf_cloudinary_migration_items SET state='pending'")){item!.state="pending";item!.error=null;return result([],1);}
    throw new Error("Unhandled fixture SQL: "+s);
  };
  const oldQuery=pool.query,oldConnect=pool.connect,oldFetch=globalThis.fetch;
  pool.query=db as unknown as typeof pool.query;
  pool.connect=(async()=>({query:db,release(){}})) as unknown as typeof pool.connect;
  const mockedFetch=((url,init)=>provider({failure:fail,onUpload:id=>{uploads++;if(id.includes("migration-"))assert.ok(item?.backup_bytes,"backup precedes remote upload");}})(url,init)) as typeof fetch;
  globalThis.fetch=mockedFetch;
  const app=Fastify();await app.register(cookie);await app.register(cloudinaryRoutes,{fetcher:mockedFetch,scanner:async()=>"clean"});await app.register(databaseMediaRoutes,{scanner:async()=>"clean"});
  const admin="Bearer "+await signAccessToken({sub:"1",email:"fixture@example.test",name:"Fixture",role:"admin"});
  const editor="Bearer "+await signAccessToken({sub:"2",email:"fixture@example.test",name:"Fixture",role:"editor"});
  const root="/api/admin/settings/cloudinary";
  const call=async(method:"GET"|"POST"|"PUT",url:string,payload?:object,status=200,authorization=admin)=>{
    const r=await app.inject({method,url,payload,headers:{authorization}});assert.equal(r.statusCode,status,url+" "+r.body.slice(0,250));assert.ok(!r.body.includes(credentials.apiSecret));return r.json();
  };
  const meta={filename:"fixture.png",folder:"Uploads",alt_text:"Fixture alt",title:"Fixture title",description:"",caption:""};
  try{
    assert.equal((await app.inject({method:"GET",url:root})).statusCode,401);
    await call("GET",root,undefined,403,editor);
    await call("POST",root+"/test",{...credentials,apiSecret:"invalid-secret",enabled:true},400);
    await call("POST",root+"/test",{...credentials,enabled:false});
    await call("PUT",root,{...credentials,enabled:false});
    assert.ok(config&&!config.credentials_encrypted.includes(credentials.apiSecret));
    assert.equal(JSON.parse(decryptSecret(config!.credentials_encrypted)).apiSecret,credentials.apiSecret);
    const old=await storeDatabaseMedia(meta,"image/png",png,"1",async()=>"clean");
    assert.equal(uploads,0);
    assert.equal((await app.inject({method:"GET",url:old.url})).statusCode,200);
    await call("PUT",root,{cloudName:credentials.cloudName,enabled:true});
    const created=await storeDatabaseMedia(meta,"image/png",png,"1",async()=>"clean");
    assert.equal(uploads,1);assert.equal(created.alt_text,"Fixture alt");assert.ok(created.cloudinary_url);
    const redirected=await app.inject({method:"GET",url:created.url});
    assert.equal(redirected.statusCode,302);assert.equal(redirected.headers.location,created.cloudinary_url);
    assert.equal((await app.inject({method:"GET",url:created.url+"?local=1"})).statusCode,200);
    fail=true;await assert.rejects(()=>storeDatabaseMedia(meta,"image/png",png,"1",async()=>"clean"),CloudinaryError);assert.equal(media.size,2);
    await call("POST",root+"/migration/start",{},400);
    const started=await call("POST",root+"/migration/start",{confirmed:true},201);
    assert.equal(started.job.counts.pending,1);assert.equal(uploads,2);
    const failed=await call("POST",root+"/migration/"+job!.id+"/step",{confirmed:true});
    assert.equal(failed.job.counts.failed,1);assert.equal(media.get(old.id)!.url,old.url);
    assert.ok(files.get(old.id)!.content.equals(item!.backup_bytes));
    fail=false;await call("POST",root+"/migration/"+job!.id+"/retry",{confirmed:true});
    const done=await call("POST",root+"/migration/"+job!.id+"/step",{confirmed:true});
    assert.equal(done.job.counts.succeeded,1);assert.equal(media.get(old.id)!.url,old.url);
    assert.ok(files.get(old.id)!.content.equals(item!.backup_bytes));
    assert.equal((await app.inject({method:"GET",url:old.url})).statusCode,302);
    await call("PUT",root,{cloudName:credentials.cloudName,enabled:false});
    assert.equal((await app.inject({method:"GET",url:old.url})).statusCode,200);
  }finally{await app.close();pool.query=oldQuery;pool.connect=oldConnect;globalThis.fetch=oldFetch;}
});

test("opaque Cloudinary credentials are accepted without unsafe auth separators or control characters",()=>{
  assert.equal(cloudinaryCredentials.safeParse({cloudName:"fixture-cloud",apiKey:"key+1",apiSecret:"secret+abc/="}).success,true);
  for(const v of [{apiKey:"key:bad",apiSecret:"secret"},{apiKey:"key\nother",apiSecret:"secret"},{apiKey:"key",apiSecret:"secret\nother"},{apiKey:"key",apiSecret:""}])assert.equal(cloudinaryCredentials.safeParse({cloudName:"fixture-cloud",...v}).success,false);
});
