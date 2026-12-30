import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { cpSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const source=fileURLToPath(new URL("../",import.meta.url));
const runDir=join(source,".contentflow-verification","indexing-http-"+Date.now());
mkdirSync(runDir,{recursive:true});
const cases=[{name:"alpha",allow:true,origin:"https://fixture-alpha.example.test",web:3197,api:4197},{name:"beta",allow:false,origin:"https://fixture-beta.example.test",web:3198,api:4198}];
const fixtureTime="2026-12-29T12:00:00Z",filename="google0123456789abcdef.html";
function createMock(c){
 const post={id:1,title:c.name+" public article",slug:"public-article",excerpt:"Fixture summary",featured_image:"",is_featured:false,is_editors_pick:false,is_trending:false,post_format:"standard",reading_time:3,author_id:1,published_at:fixtureTime,updated_at:fixtureTime,category_name:"Fixture category",category_slug:"fixture-category",author_name:"Fixture author",author_avatar:null,author_bio:null,content_html:"<p>Public content used for isolated indexing verification.</p>",meta_title:c.name+" article SEO",meta_description:c.name+" article description",canonical_url:"",robots_meta:"index,follow",schema_type:"BlogPosting",faqs:[],comments_enabled:false};
 const category={id:2,name:"Fixture category",slug:"fixture-category",description:"Category fixture",post_count:1,meta_title:c.name+" category SEO",meta_description:"Fixture category description"};
 const about={id:3,title:c.name+" about",slug:"about",content_html:"<p>About this fixture site.</p>",featured_image:"",meta_title:c.name+" About SEO",meta_description:"Fixture about description",status:"published",updated_at:fixtureTime,robots_meta:"index,follow",schema_type:"AboutPage",faqs:[]};
 const settings={site_title:c.name+" Site",site_description:c.name+" site description",seo_robots_index:c.allow,show_hero:false,show_editors_pick:false,show_sidebar:false,comments_global_enabled:false,schema_config:{website_name:c.name+" Website",org_name:c.name+" Publisher",org_logo:"/images/logo.svg",person_name:"Fixture author",person_url:"/about",default_post_schema:"BlogPosting"},homepage:{seo:{title:c.name+" Home SEO",description:c.name+" Home description",blogTitle:c.name+" Blog SEO",blogDescription:c.name+" Blog description"}},custom_head_code:'<meta name="fixture-custom" content="'+c.name+'">',site_contact:{email:"fixture@example.test"}};
 const sitemap={allowIndex:c.allow,homepage:true,blog:true,posts:[{slug:post.slug,published_at:fixtureTime,featured_image:"/images/example.png"},{slug:"preview"},{slug:"private",robots_meta:"noindex"}],pages:[{slug:"about",updated_at:fixtureTime},{slug:"admin"},{slug:"cf-panel"},{slug:"login"}],categories:[{slug:category.slug}],tags:[{slug:"fixture-tag"}],authors:[{id:1}]};
 return createServer((req,res)=>{
  const path=new URL(req.url,"http://127.0.0.1").pathname;
  const json=(x,status=200)=>{res.writeHead(status,{"Content-Type":"application/json"});res.end(JSON.stringify(x))};
  if(path==="/api/settings/public")return json({settings});
  if(path==="/api/public/redirect")return json({redirect:null});
  if(path==="/api/public/robots")return json({allowIndex:c.allow,content:"User-agent: *\nDisallow: /admin\nDisallow: /cf-admin\nAllow: /\nSitemap: https://wrong.example/sitemap.xml"});
  if(path==="/api/public/sitemap-data")return json(sitemap);
  if(path==="/api/posts")return json({items:[post],total:1});
  if(path==="/api/posts/public-article")return json({post,comments:[],tags:[],related:[]});
  if(path==="/api/categories")return json({items:[category]});
  if(path==="/api/tags")return json({items:[]});
  if(path==="/api/pages/about")return json({page:about});
  if(path==="/api/menus/locations")return json({locations:{header:null,footer:null,mobile:null}});
  if(path==="/api/google/site-config")return json({searchConsoleVerification:c.name+"VerificationToken",analytics:null,adsense:null,placements:[]});
  if(path==="/api/public/code-manager/active")return json({enabled:false,snippets:[],integrations:[]});
  if(path==="/api/google/verification/"+filename){res.writeHead(200,{"Content-Type":"text/plain"});return res.end("google-site-verification: "+filename)}
  if(path==="/api/auth/dashboard-session"){res.writeHead(401);return res.end()}
  return json({message:"Fixture route not found"},404);
 });
}
function copyFixture(c){
 const dir=join(runDir,c.name);mkdirSync(dir,{recursive:true});
 for(const name of ["app","components","lib"])cpSync(join(source,name),join(dir,name),{recursive:true});
 for(const name of ["next.config.ts","middleware.ts","package.json","tsconfig.json","next-env.d.ts","eslint.config.mjs"])cpSync(join(source,name),join(dir,name));
 mkdirSync(join(dir,"backend"),{recursive:true});cpSync(join(source,"backend","src"),join(dir,"backend","src"),{recursive:true});
 mkdirSync(join(dir,"public","fonts"),{recursive:true});cpSync(join(source,"public","fonts","momo-trust-sans"),join(dir,"public","fonts","momo-trust-sans"),{recursive:true});
 symlinkSync(join(source,"node_modules"),join(dir,"node_modules"),"junction");
 symlinkSync(join(source,"backend","node_modules"),join(dir,"backend","node_modules"),"junction");
 return dir;
}
function envFor(c){
 const env={};for(const key of ["Path","PATH","SystemRoot","SYSTEMROOT","WINDIR","TEMP","TMP","HOME","USERPROFILE","APPDATA","LOCALAPPDATA","COMSPEC","PATHEXT"])if(process.env[key]!==undefined)env[key]=process.env[key];
 return {...env,NODE_ENV:"development",NEXT_TELEMETRY_DISABLED:"1",NEXT_PUBLIC_SITE_URL:c.origin,NEXT_PUBLIC_API_URL:"http://127.0.0.1:"+c.web,API_INTERNAL_URL:"http://127.0.0.1:"+c.api,CONTENTFLOW_API_FORWARD_URL:"http://127.0.0.1:"+c.api,NODE_OPTIONS:"--max-old-space-size=2048",REVALIDATE_SECRET:"fixture-only-no-real-secret-123456789"};
}
async function request(c,path){
 const res=await fetch("http://127.0.0.1:"+c.web+path,{redirect:"manual",headers:{"User-Agent":"Googlebot"},signal:AbortSignal.timeout(90000)});
 const text=await res.text();return {status:res.status,header:res.headers.get("x-robots-tag"),text,location:res.headers.get("location")};
}
function robotsMeta(html){return [...html.matchAll(/<meta\b[^>]*name=["']robots["'][^>]*>/gi)].map(m=>m[0]);}
function canonical(html){const tag=html.match(/<link\b[^>]*rel=["']canonical["'][^>]*>/i)?.[0];return tag?.match(/href=["']([^"']+)/i)?.[1]}
function assertPrivate(path,r){
 assert.match(r.header??"",/noindex\s*,\s*nofollow/i,path+" missing noindex/nofollow header");
 if(r.status>=200&&r.status<300&&r.text.includes("<html"))assert.ok(robotsMeta(r.text).some(m=>/noindex,?\s*nofollow/i.test(m)),path+" missing noindex/nofollow meta: "+robotsMeta(r.text));
}
function assertPublic(c,path,r){
 assert.equal(r.status,200,path+" returned "+r.status);
 assert.equal(new URL(canonical(r.text)).href,new URL(path,c.origin).href,path+" canonical mismatch");
 const metas=robotsMeta(r.text);
 assert.ok(metas.some(m=>c.allow?/\bindex,\s*follow/i.test(m)&&!/noindex/i.test(m):/noindex,\s*follow/i.test(m)),path+" robots mismatch: "+metas);
 assert.ok(!r.header?.includes("nofollow"),path+" unexpected private header");
}
for(const c of cases){
 const dir=copyFixture(c),mock=createMock(c);
 await new Promise((ok,fail)=>{mock.once("error",fail);mock.listen(c.api,"127.0.0.1",ok)});
 let child,logs="";
 try{
  child=spawn(process.execPath,[join(dir,"node_modules","next","dist","bin","next"),"dev","--hostname","127.0.0.1","--port",String(c.web)],{cwd:dir,env:envFor(c),windowsHide:true,stdio:["ignore","pipe","pipe"]});
  const append=b=>{logs+=b.toString();if(logs.length>150000)logs=logs.slice(-150000)};
  child.stdout.on("data",append);child.stderr.on("data",append);
  for(let attempt=0;attempt<120&&!/Ready in|ready - started server/i.test(logs);attempt++){if(child.exitCode!==null)throw Error("Fixture Next exited: "+logs.slice(-4000));await sleep(500)}
  assert.match(logs,/Ready in|ready - started server/i,"Fixture server did not become ready");
  console.log(c.name+": isolated Next dev server ready");
  const publicPaths=["/","/blog","/about","/blog/public-article","/category/fixture-category"];
  for(const path of publicPaths){
   const r=await request(c,path);
   try{assertPublic(c,path,r)}catch(e){writeFileSync(join(dir,"failed-public.html"),r.text);throw e}
   assert.ok(r.text.includes(c.origin),path+" missing per-site structured URL");
   if(path==="/"){assert.match(r.text,/name="google-site-verification"/);assert.ok(r.text.includes(c.name+"VerificationToken"));assert.ok(r.text.includes(c.name+" Publisher"))}
   console.log(c.name+path+" 200; own canonical + "+(c.allow?"index":"noindex")+",follow");
  }
  const privatePaths=["/admin/login","/admin","/admin/forgot-pws","/admin/ai-studio","/cf-admin","/cf-panel","/blog/preview","/uploads/forms/fixture.pdf"];
  for(const path of privatePaths){
   const r=await request(c,path);
   try{assertPrivate(path,r)}catch(e){writeFileSync(join(dir,"failed-private.html"),r.text);throw e}
   console.log(c.name+path+" "+r.status+"; noindex,nofollow");
  }
  const directApi=await request(c,"/api/google-verification/"+filename);assertPrivate("/api/google-verification",directApi);
  const google=await request(c,"/"+filename);assert.equal(google.status,200);assert.equal(google.text,"google-site-verification: "+filename);
  const robots=await request(c,"/robots.txt");assert.equal(robots.status,200);
  assert.doesNotMatch(robots.text,/Disallow:\s*\/(?:admin|cf-admin|cf-panel|blog\/preview)(?:\s|\/|$)/i);
  if(c.allow){assert.ok(robots.text.includes(c.origin+"/sitemap.xml"));assert.doesNotMatch(robots.text,/wrong\.example/)}else assert.doesNotMatch(robots.text,/Sitemap:/i);
  for(const path of ["/sitemap.xml","/sitemap-index.xml","/sitemaps/posts.xml","/sitemaps/pages.xml","/sitemaps/categories.xml","/sitemaps/images.xml"]){
   const r=await request(c,path);assert.equal(r.status,200,path);
   assert.doesNotMatch(r.text,/\/admin(?:[<\/]|$)|\/cf-panel|\/cf-admin|\/login|\/blog\/preview|\/blog\/private/);
   if(c.allow){assert.match(r.text,/<loc>/);assert.ok(r.text.includes(c.origin));assert.ok(!r.text.includes((c.name==="alpha"?"fixture-beta":"fixture-alpha")+".example.test"))}
   else assert.doesNotMatch(r.text,/<loc>/);
   console.log(c.name+path+" 200; "+(c.allow?"public URLs only":"empty by site policy"));
  }
  console.log(c.name+" PASS: metadata, private headers, robots, sitemap and Google verification served over actual local HTTP.");
 }finally{
  if(child&&child.exitCode===null){try{execFileSync("taskkill",["/PID",String(child.pid),"/T","/F"],{windowsHide:true,stdio:"ignore"})}catch{child.kill()}}
  mock.closeAllConnections();await new Promise(ok=>mock.close(ok));
  if(logs)writeFileSync(join(dir,"next-fixture.log"),logs);
 }
}
console.log("PASS: both independent isolated site origins, index policies and private routes. No live services, data, or GitHub repositories changed.");
