import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { isPrivateIndexPath, privateIndexPrefixes, privateRobotsHeader } from "../lib/indexing-policy";
import { getSiteUrl, validSiteOrigin } from "../lib/site-origin";
import { publicContentMetadata, publicMetadata } from "../lib/public-metadata";
import { publicSitemapFromData } from "../lib/public-sitemap";
import sitemap from "../app/sitemap";
import robots from "../app/robots";
import { GET as sitemapIndex } from "../app/sitemap-index.xml/route";
import { GET as sitemapChild } from "../app/sitemaps/[id]/route";
import { middleware } from "../middleware";
import nextConfig from "../next.config";
import { GET as verifyGoogleFile } from "../app/api/google-verification/[filename]/route";

const site = getSiteUrl();
const feed = {
  allowIndex: true, homepage: true, blog: true,
  posts: [
    {slug:"public-article",featured_image:"/images/photo.png",published_at:"2026-12-29T12:00:00Z"},
    {slug:"preview"}, {slug:"draft",status:"draft"}, {slug:"unlisted",robots_meta:"noindex,follow"},
    {slug:"elsewhere",canonical_url:"https://other.example/blog/elsewhere"}, {slug:"../admin"},
    {slug:"private-image",featured_image:"/uploads/forms/private.pdf"}
  ],
  pages: [{slug:"about"},{slug:"admin"},{slug:"cf-admin"},{slug:"cf-panel"},{slug:"login"},{slug:"%61dmin"},{slug:"blog"}],
  categories: [{slug:"public-category"}],tags:[{slug:"public-tag"}],authors:[{id:12},{id:"../admin"}]
};

test("private indexing boundaries and metadata are independent of global SEO", async () => {
  for (const path of ["/admin","/admin/login","/cf-admin","/cf-panel","/blog/preview","/api/settings","/uploads/forms/a.pdf","/login","/%61dmin/posts"]) {
    assert.ok(isPrivateIndexPath(path),path);
    const metadata = publicMetadata({title:"Private",path,globalIndexEnabled:true});
    assert.deepEqual(metadata.robots,{index:false,follow:false},path);
    const detail=publicContentMetadata({title:"Private",robots_meta:"index,follow"},path,{title:"Private"});
    assert.equal((detail.robots as {index:boolean}).index,false,path);
    assert.equal((detail.robots as {follow:boolean}).follow,false,path);
  }
  for (const path of ["/","/blog","/blog/admin","/category/test","/admin-assets/icon.png"]) assert.equal(isPrivateIndexPath(path),false,path);
  for (const path of ["/admin/login","/cf-admin","/cf-panel","/blog/preview","/admin/ai-studio","/uploads/forms/fixture.pdf"]) {
    const response=await middleware(new NextRequest(site+path));
    assert.equal(response.headers.get("x-robots-tag"),privateRobotsHeader,path);
  }
  const routes=await nextConfig.headers!();
  for(const path of privateIndexPrefixes)assert.ok(routes.some(r=>r.source===path+"/:path*"&&r.headers.some(h=>h.key.toLowerCase()==="x-robots-tag"&&h.value===privateRobotsHeader)));
});

test("configured site origin cannot be overridden by credentials, path, query or host injection",()=>{
  assert.equal(validSiteOrigin("https://site-a.example"),"https://site-a.example");
  for(const value of ["javascript:foo","https://x.example/a","https://a:b@x.example","https://x.example?foo=bar","https://x.example/#x"])assert.equal(validSiteOrigin(value),undefined);
  for(const origin of ["https://site-a.example","https://site-b.example"]){
    const data=publicSitemapFromData(feed,origin);
    const urls=Object.values(data.groups).flat().map(e=>e.url);
    assert.ok(urls.includes(origin+"/blog/public-article"));
    assert.ok(urls.includes(origin+"/about"));
    assert.ok(urls.includes(origin+"/category/public-category"));
    assert.ok(urls.every(url=>url.startsWith(origin+"/")&&!isPrivateIndexPath(new URL(url).pathname)));
    assert.equal(data.groups.posts.some(e=>e.images?.some(x=>x.includes("/uploads/forms/"))),false);
    assert.ok(!urls.some(x=>x.includes("draft")||x.includes("unlisted")||x.includes("elsewhere")||x.includes("preview")));
  }
});

test("main/index/child sitemap share strict authoritative policy and public routes",async t=>{
  let current:unknown=feed;
  t.mock.method(globalThis,"fetch",async()=>Response.json(current));
  const request=new Request(site+"/sitemaps/posts.xml");
  const enabled=await sitemap();
  assert.ok(enabled.some(x=>x.url===site+"/blog/public-article"));
  assert.ok(enabled.some(x=>x.url===site+"/category/public-category"));
  const index=await (await sitemapIndex()).text();
  assert.match(index,/sitemaps\/posts\.xml/);
  assert.match(index,/sitemaps\/categories\.xml/);
  const child=await (await sitemapChild(request,{params:Promise.resolve({id:"posts.xml"})})).text();
  assert.match(child,/public-article/);
  assert.doesNotMatch(child,/preview|draft|unlisted|elsewhere/);
  for(const disabled of [{...feed,allowIndex:false},{...feed,allowIndex:undefined},{}]){
    current=disabled;
    assert.deepEqual(await sitemap(),[]);
    assert.doesNotMatch(await (await sitemapIndex()).text(),/<loc>/);
    assert.doesNotMatch(await (await sitemapChild(request,{params:Promise.resolve({id:"posts.xml"})})).text(),/<loc>/);
  }
});

test("public robots preserves custom public rules and permits noindex document crawl while filtering sitemap URLs",async t=>{
  t.mock.method(globalThis,"fetch",async()=>Response.json({allowIndex:true,content:"User-agent: *\nAllow: /\nDisallow: /admin/login\nDisallow: /blog/excluded\nSitemap: https://other.example/sitemap.xml\nSitemap: "+site+"/admin/login\nSitemap: "+site+"/sitemap-index.xml"}));
  const output=await robots(),groups=Array.isArray(output.rules)?output.rules:[output.rules];
  assert.ok(!groups[0]?.disallow?.includes("/admin"));
  assert.ok(groups[0]?.disallow?.includes("/api"));
  assert.ok(!groups[0]?.disallow?.includes("/blog/preview"));
  assert.ok(groups[0]?.disallow?.includes("/blog/excluded"));
  assert.ok(groups[0]?.allow?.includes("/admin/login"));
  assert.ok(groups[0]?.allow?.includes("/blog/preview"));
  assert.deepEqual(output.sitemap,[site+"/sitemap-index.xml"]);
});

test("Google verification rewrite preserves configured exact verification file",async t=>{
  const filename="google0123456789abcdef.html";
  const target=await middleware(new NextRequest(site+"/"+filename));
  assert.ok(target.headers.get("x-middleware-rewrite")?.endsWith("/api/google-verification/"+filename));
  t.mock.method(globalThis,"fetch",async()=>new Response("google-site-verification: "+filename));
  const response=await verifyGoogleFile(new Request(site+"/"+filename),{params:Promise.resolve({filename})});
  assert.equal(response.status,200);assert.equal(await response.text(),"google-site-verification: "+filename);
});