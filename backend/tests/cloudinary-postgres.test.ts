import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID,createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "pg";
import sharp from "sharp";
const base=new URL(process.env.DATABASE_URL??"postgresql://fixture:fixture@127.0.0.1:1/fixture");
const local=process.env.CONTENTFLOW_TEST_LOCAL_FIXTURES==="1"&&["localhost","127.0.0.1","[::1]"].includes(base.hostname);
test("Cloudinary schema and upload/migration lifecycle in a disposable PostgreSQL database",{skip:!local,timeout:120000},async()=>{
  const name="cf_cloudinary_test_"+randomUUID().replace(/-/g,"").slice(0,16);
  assert.match(name,/^cf_cloudinary_test_[a-f0-9]{16}$/);
  const managerUrl=new URL(base);managerUrl.pathname="/postgres";
  const manager=new Client({connectionString:managerUrl.href,connectionTimeoutMillis:5000});
  const originalFetch=globalThis.fetch;
  let created=false,app:Awaited<ReturnType<typeof import("../src/app.js").buildApp>>|undefined,pool:typeof import("../src/db/pool.js").pool|undefined;
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),"cf-cloudinary-fixture-"));
  try{
    await manager.connect();await manager.query('CREATE DATABASE "'+name+'"');created=true;
    base.pathname="/"+name;process.env.DATABASE_URL=base.href;process.env.CONTENTFLOW_LEGACY_MEDIA_ROOT=temp;
    process.env.NEXT_PUBLIC_SITE_URL="http://127.0.0.1:9";
    const image=await sharp({create:{width:2,height:2,channels:4,background:"#123456"}}).png().toBuffer();
    await fs.mkdir(path.join(temp,"images"));const legacy="/images/cloudinary-test.png";
    await fs.writeFile(path.join(temp,"images","cloudinary-test.png"),image);
    const credentials={cloudName:"fixture-cloud",apiKey:"fixture-key",apiSecret:"fixture-secret-only"};
    let fail=false;
    globalThis.fetch=(async(url,init)=>{
      const target=String(url);
      if(target.endsWith("/ping"))return Response.json({status:"ok"});
      if(target.endsWith("/image/upload")){
        if(fail)return new Response("fixture failure",{status:500});
        const form=init?.body as FormData,pid=String(form.get("public_id")),version=1234567890;
        return Response.json({public_id:pid,asset_id:"fixture-"+createHash("sha256").update(pid).digest("hex").slice(0,16),version,resource_type:"image",type:"upload",format:"png",bytes:(form.get("file") as Blob).size,width:2,height:2,
          signature:createHash("sha1").update("public_id="+pid+"&version="+version+credentials.apiSecret).digest("hex"),
          secure_url:"https://res.cloudinary.com/fixture-cloud/image/upload/v"+version+"/"+pid+".png"});
      }
      if(target.startsWith("https://res.cloudinary.com/"))return new Response(null,{headers:{"Content-Type":"image/png"}});
      if(target.endsWith("/api/revalidate"))return Response.json({ok:true});
      throw new Error("Unexpected network request in disposable fixture.");
    }) as typeof fetch;
    const {runMigrations}=await import("../src/db/migrate.js");await runMigrations();
    pool=(await import("../src/db/pool.js")).pool;
    const {buildApp}=await import("../src/app.js"),{signAccessToken}=await import("../src/utils/crypto.js");
    app=await buildApp(undefined,undefined,async()=>"clean");
    const admin=(await pool.query("INSERT INTO users(name,email,password_hash,role,avatar_url) VALUES('Fixture','cloudinary@example.test','fixture','admin','') RETURNING id")).rows[0];
    const authorization="Bearer "+await signAccessToken({sub:String(admin.id),name:"Fixture",email:"cloudinary@example.test",role:"admin"});
    const call=async(method:"GET"|"POST"|"PUT"|"PATCH",url:string,payload?:object,status=200)=>{
      const response=await app!.inject({method,url,headers:{authorization},payload});
      assert.equal(response.statusCode,status,url+" "+response.body.slice(0,200));assert.ok(!response.body.includes(credentials.apiSecret));return response.json();
    };
    const root="/api/admin/settings/cloudinary";
    const upload={filename:"fixture.png",folder:"Uploads",alt_text:"Fixture alt",data_url:"data:image/png;base64,"+image.toString("base64")};
    const original=(await call("POST","/api/admin/media/upload",upload,201)).media;
    await pool.query("INSERT INTO posts(title,slug,featured_image) VALUES('Fixture','cloudinary-fixture',$1)",[legacy]);
    await call("PUT",root,{...credentials,enabled:true});
    const newImage=(await call("POST","/api/admin/media/upload",upload,201)).media;
    assert.ok(newImage.cloudinary_url);assert.equal(newImage.alt_text,"Fixture alt");
    assert.equal((await app.inject({method:"GET",url:newImage.url})).statusCode,302);
    assert.equal((await app.inject({method:"GET",url:newImage.url+"?local=1"})).statusCode,200);
    const before=(await pool.query("SELECT count(*)::int AS n FROM media")).rows[0].n;
    fail=true;await call("POST","/api/admin/media/upload",upload,503);fail=false;
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM media")).rows[0].n,before);
    const started=await call("POST",root+"/migration/start",{confirmed:true},201);const id=started.job.id;
    assert.ok(started.job.counts.pending>=2);
    let progress=started;
    for(let i=0;i<Math.min(started.job.total+2,100);i++){if(!progress.job.counts.pending)break;progress=await call("POST",root+"/migration/"+id+"/step",{confirmed:true});}
    const migrated=(await pool.query("SELECT url,cloudinary_url FROM media WHERE id=$1",[original.id])).rows[0];
    assert.equal(migrated.url,original.url);assert.ok(migrated.cloudinary_url);
    const post=(await pool.query("SELECT featured_image FROM posts WHERE slug='cloudinary-fixture'")).rows[0];
    assert.match(post.featured_image,/^\/api\/media\/files\//);
    assert.deepEqual(await fs.readFile(path.join(temp,"images","cloudinary-test.png")),image);
    const backed=(await pool.query("SELECT count(*)::int AS n FROM cf_cloudinary_migration_items WHERE job_id=$1 AND state='succeeded' AND backup_bytes IS NOT NULL",[id])).rows[0];
    assert.ok(backed.n>=2);
  }finally{
    globalThis.fetch=originalFetch;
    if(app)await app.close();if(pool)await pool.end();
    if(created)await manager.query('DROP DATABASE "'+name+'" WITH (FORCE)');
    await manager.end();
    if(path.dirname(path.resolve(temp))===path.resolve(os.tmpdir())&&path.basename(temp).startsWith("cf-cloudinary-fixture-"))await fs.rm(temp,{recursive:true,force:true});
  }
});

