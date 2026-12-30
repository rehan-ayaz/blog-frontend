import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { Client } from "pg";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";

dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)), quiet: true });
const base = new URL(process.env.DATABASE_URL ?? "postgresql://not-configured.invalid/postgres");
const local = process.env.CONTENTFLOW_TEST_LOCAL_FIXTURES === "1" && ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
const dbName = "cf_seo_policy_test_" + randomUUID().replace(/-/g, "").slice(0, 16);

test("API sitemap and media updates use shared SEO policies", { skip: !local }, async (t) => {
  const managerUrl = new URL(base); managerUrl.pathname = "/postgres";
  const manager = new Client({ connectionString: managerUrl.href });
  await manager.connect();
  let created = false;
  try {
    await manager.query('CREATE DATABASE "' + dbName + '"'); created = true;
    base.pathname = "/" + dbName;
    Object.assign(process.env, { DATABASE_URL: base.href, CONTENTFLOW_USE_HOSTED_DATABASE: "false", NODE_ENV: "test",
      NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3000", REDIS_URL: "redis://127.0.0.1:1", SCHEDULED_PUBLISHING_ENABLED: "false" });
    const { pool } = await import("../src/db/pool.js");
    const { runMigrations } = await import("../src/db/migrate.js");
    const { seoRoutes } = await import("../src/routes/seo.js");
    const { cache } = await import("../src/cache/redis.js");
    const { default: Fastify } = await import("fastify");
    const { default: cookie } = await import("@fastify/cookie");
    const { adminRoutes } = await import("../src/routes/admin.js");
    const { publicRoutes } = await import("../src/routes/public.js");
    const { postsRoutes } = await import("../src/routes/posts.js");
    const { categoriesRoutes } = await import("../src/routes/categories.js");
    const { formsRoutes } = await import("../src/routes/forms.js");
    const { signAccessToken } = await import("../src/utils/crypto.js");
    const refreshScopes: string[] = [];
    t.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
      refreshScopes.push(JSON.parse(String(init?.body)).scope);
      return new Response("{}", { status: 200 });
    });
    const app = Fastify();
    await app.register(cookie);
    await app.register(seoRoutes);
    await app.register(adminRoutes);
    await app.register(publicRoutes, { recaptcha: {} as never });
    await app.register(postsRoutes);
    await app.register(categoriesRoutes);
    await app.register(formsRoutes);
    try {
      await runMigrations();
      for (const [slug, canonical, status, robots] of [
        ["same","http://localhost:3000/blog/same","published","index,follow"],
        ["automatic","","published","index,follow"],
        ["port","http://localhost:3001/blog/port","published","index,follow"],
        ["protocol","https://localhost:3000/blog/protocol","published","index,follow"],
        ["alternative","/blog/same","published","index,follow"],
        ["hidden","http://localhost:3000/blog/hidden","published","noindex,follow"],
        ["draft","/blog/draft","draft","index,follow"],
      ]) await pool.query("INSERT INTO posts (title,slug,canonical_url,status,robots_meta) VALUES ($1,$1,$2,$3,$4)",
        [slug,canonical,status,robots]);
      for (const [slug, canonical, status, robots] of [
        ["same-page","http://localhost:3000/same-page","published","index,follow"],
        ["other-page","http://localhost:3001/other-page","published","index,follow"],
        ["hidden-page","/hidden-page","published","noindex,follow"],
        ["draft-page","/draft-page","draft","index,follow"],
      ]) await pool.query("INSERT INTO pages (title,slug,seo_options,status,robots_meta) VALUES ($1,$1,$2::jsonb,$3,$4)",
        [slug,JSON.stringify({canonicalUrl:canonical}),status,robots]);
      const res = await app.inject({method:"GET",url:"/api/public/sitemap-data"});
      assert.equal(res.statusCode,200,res.body);
      const body = res.json();
      assert.deepEqual(body.posts.map((p:{slug:string})=>p.slug).sort(),["automatic","same"]);
      assert.deepEqual(body.pages.map((p:{slug:string})=>p.slug),["same-page"]);
      await pool.query("INSERT INTO settings(key,value) VALUES ('seo_robots_index','false'::jsonb)");
      const disabled = (await app.inject({method:"GET",url:"/api/public/sitemap-data"})).json();
      assert.deepEqual(disabled,{allowIndex:false,homepage:false,blog:false,posts:[],pages:[],categories:[],tags:[],authors:[]});
      const robots = (await app.inject({method:"GET",url:"/api/public/robots"})).json();
      assert.equal(robots.allowIndex,false);
      await pool.query("UPDATE settings SET value='true'::jsonb WHERE key='seo_robots_index'");
      const enabled = (await app.inject({method:"GET",url:"/api/public/sitemap-data"})).json();
      assert.equal(enabled.allowIndex,true);
      assert.deepEqual(enabled.posts.map((p:{slug:string})=>p.slug).sort(),["automatic","same"]);
      // A real admin media PATCH must invalidate cached public article responses
      // and the frontend's post/page cache tags without rewriting article content.
      const { rows: [user] } = await pool.query("INSERT INTO users(name,email,password_hash,role) VALUES ('SEO fixture','audit@test.invalid','fixture','admin') RETURNING id");
      const headers = { authorization: "Bearer " + await signAccessToken({ sub: String(user.id), name: "SEO fixture", email: "audit@test.invalid", role: "admin" }) };
      const created = await app.inject({ method: "POST", url: "/api/admin/media", headers, payload: { name: "Test cover", type: "image", url: "/test-cover.png", alt_text: "Original description" } });
      assert.equal(created.statusCode, 201, created.body);
      const mediaId = created.json().media.id;
      await pool.query("UPDATE posts SET featured_image='/test-cover.png' WHERE slug='same'");
      await pool.query("UPDATE pages SET featured_image='/test-cover.png' WHERE slug='same-page'");
      const getPost = async () => (await app.inject({method:"GET",url:"/api/posts/same"})).json().post;
      const getPage = async () => (await app.inject({method:"GET",url:"/api/pages/same-page"})).json().page;
      assert.equal((await getPost()).featured_image_alt,"Original description");
      assert.equal((await getPage()).featured_image_alt,"Original description");
      const update = await app.inject({method:"PATCH",url:"/api/admin/media/"+mediaId,headers,payload:{alt_text:"Updated accessible description"}});
      assert.equal(update.statusCode,200,update.body);
      assert.equal((await getPost()).featured_image_alt,"Updated accessible description");
      assert.equal((await getPage()).featured_image_alt,"Updated accessible description");
      assert.deepEqual(refreshScopes,["media","media"]);

      const call=async(method:"GET"|"PUT"|"POST"|"PATCH",url:string,payload?:object,expected=200)=>{
        const response=await app.inject({method,url,headers,payload});
        assert.equal(response.statusCode,expected,url+" "+response.body);
        return response.json();
      };
      const {readHomepageConfig}=await import("../src/homepage.js");
      const {readListingSeo,resolveListingSeo}=await import("../src/seo-listing.js");
      const initial=readHomepageConfig({});
      const seo={...initial.seo,title:"Home fixture title",description:"Home fixture description",socialTitle:"Home OG",socialDescription:"Home OG desc",socialImage:"/home.png",blogTitle:"Blog fixture title",blogDescription:"Blog fixture description",blogSocialTitle:"Blog OG",blogSocialDescription:"Blog OG desc",blogSocialImage:"/blog.png"};
      await call("PUT","/api/admin/settings",{homepage:{...initial,seo}});
      await call("PUT","/api/admin/seo/listing/homepage/0",{robotsMeta:"noindex,follow",twitterUseFacebook:false,twitterTitle:"Home X",twitterImage:"/home-x.png"});
      await call("PUT","/api/admin/seo/listing/blog/0",{canonicalUrl:"/blog",twitterUseFacebook:false,twitterTitle:"Blog X",twitterCard:"summary"});
      const settings=(await call("GET","/api/settings/public")).settings;
      assert.deepEqual(readHomepageConfig(settings).seo,seo);
      assert.equal(readListingSeo(settings["listing_seo:homepage:0"]).twitterTitle,"Home X");
      assert.equal(readListingSeo(settings["listing_seo:blog:0"]).twitterTitle,"Blog X");
      const category=(await call("POST","/api/admin/categories",{name:"Fixture category",slug:"fixture-category",meta_title:"Category original"},201)).category;
      await call("PUT","/api/admin/categories/"+category.id,{name:"Fixture category",slug:"fixture-category",meta_title:"Category updated",meta_description:"Category description"});
      await call("PUT","/api/admin/seo/listing/category/"+category.id,{robotsMeta:"noindex,follow",ogTitle:"Category OG",ogImage:"/category.png",twitterUseFacebook:false,twitterTitle:"Category X"});
      const cat=(await call("GET","/api/categories")).items.find((r:{id:number})=>r.id===category.id);
      assert.equal(cat.meta_title,"Category updated");
      const tag=(await call("POST","/api/admin/tags",{name:"Fixture tag",slug:"fixture-tag",meta_title:"Tag original"},201)).tag;
      await call("PUT","/api/admin/tags/"+tag.id,{name:"Fixture tag",slug:"fixture-tag",meta_title:"Tag updated",meta_description:"Tag description"});
      await call("PUT","/api/admin/seo/listing/tag/"+tag.id,{canonicalUrl:"/category/fixture-category",ogTitle:"Tag OG",twitterUseFacebook:false,twitterTitle:"Tag X"});
      const tagRow=(await call("GET","/api/tags")).items.find((r:{id:number})=>r.id===tag.id);
      assert.equal(tagRow.meta_title,"Tag updated");
      const {rows:[author]}=await pool.query("INSERT INTO users(name,email,password_hash,role) VALUES ('Author fixture','author-seo@test.invalid','fixture','author') RETURNING id");
      await pool.query("UPDATE posts SET author_id=$1 WHERE slug='same'",[author.id]);
      await call("PUT","/api/admin/users/"+author.id,{name:"Author updated",email:"author-seo@test.invalid",role:"author",status:"active",bio:"Updated author bio"});
      await call("PUT","/api/admin/seo/listing/author/"+author.id,{metaTitle:"Author SEO title",metaDescription:"Author SEO description",twitterUseFacebook:false,twitterTitle:"Author X",robotsMeta:"noindex,follow"});
      const profile=(await call("GET","/api/authors/"+author.id)).author;
      assert.equal(profile.name,"Author updated");assert.equal(profile.bio,"Updated author bio");
      const form=(await call("POST","/api/admin/forms",{name:"Fixture Form",slug:"fixture-form",description:"Original form",status:"draft"},201)).form;
      await call("PUT","/api/admin/forms/"+form.id,{name:"Updated Form",slug:"fixture-form",description:"Updated form",status:"published",settings:{},styling:{},notifications:{},steps:[{step_key:"step-1",title:"One"}],fields:[]});
      await call("PUT","/api/admin/seo/listing/form/"+form.id,{metaTitle:"Form SEO title",metaDescription:"Form SEO description",robotsMeta:"noindex,follow",twitterUseFacebook:false,twitterTitle:"Form X"});
      const publicForm=(await call("GET","/api/forms/fixture-form")).form;
      assert.equal(publicForm.name,"Updated Form");
      // The separate API repository lacks Next.js sources. Always run the API
      // assertions; run actual rendered metadata assertions when the frontend
      // is present in the monorepo (missing helpers then fail rather than skip).
      await t.test("frontend metadata renders API settings and content", {
        skip: existsSync(new URL("../../app",import.meta.url)) ? false : "Requires the frontend monorepo"
      }, async () => {
        const {publicMetadata,archiveSeoFields,authorSeoFields,formSeoFields}=await import("../../lib/public-metadata.ts");
        const {homepageListingFields,blogListingFields}=await import("../../lib/public-seo-audit.ts");
        const {buildAuthorProfileJsonLd}=await import("../../lib/seo.ts");
        const homeMeta=publicMetadata({...homepageListingFields(seo,settings["listing_seo:homepage:0"]),globalIndexEnabled:true});
        const blogMeta=publicMetadata({...blogListingFields(seo,settings["listing_seo:blog:0"]),globalIndexEnabled:true});
        assert.equal(homeMeta.title,"Home fixture title");assert.equal(homeMeta.openGraph?.title,"Home OG");assert.equal(homeMeta.twitter?.title,"Home X");
        assert.equal((homeMeta.robots as {index:boolean}).index,false);assert.equal(blogMeta.title,"Blog fixture title");assert.equal(blogMeta.twitter?.title,"Blog X");assert.equal(blogMeta.twitter?.card,"summary");
        const catMeta=publicMetadata(archiveSeoFields("category",cat.slug,cat));
        assert.equal(catMeta.title,"Category updated");assert.equal(catMeta.openGraph?.title,"Category OG");assert.equal(catMeta.twitter?.title,"Category X");assert.equal((catMeta.robots as {index:boolean}).index,false);
        const tagMeta=publicMetadata(archiveSeoFields("tag",tagRow.slug,tagRow));
        assert.equal(tagMeta.title,"Tag updated");assert.equal(tagMeta.alternates?.canonical,"/category/fixture-category");assert.equal(tagMeta.twitter?.title,"Tag X");
        const authorMeta=publicMetadata(authorSeoFields(profile));
        assert.equal(authorMeta.title,"Author SEO title");assert.equal(authorMeta.description,"Author SEO description");assert.equal(buildAuthorProfileJsonLd(profile).mainEntity.name,"Author updated");
        const formMeta=publicMetadata(formSeoFields(publicForm));
        assert.equal(formMeta.title,"Form SEO title");assert.equal(formMeta.description,"Form SEO description");assert.equal(formMeta.twitter?.title,"Form X");
      });
      const rows=await pool.query("SELECT key,value FROM settings WHERE key LIKE 'listing_seo:%'");
      assert.equal(rows.rowCount,6);
      assert.equal(readListingSeo(rows.rows.find(r=>r.key==="listing_seo:category:"+category.id)?.value).ogTitle,"Category OG");
      const publicSettings=(await call("GET","/api/settings/public")).settings;
      assert.equal(publicSettings["listing_seo:category:"+category.id],undefined);
      assert.equal(publicSettings["listing_seo:form:"+form.id],undefined);
      const newSitemap=await call("GET","/api/public/sitemap-data");
      assert.equal(newSitemap.homepage,false);assert.equal(newSitemap.blog,true);
      assert.ok(!newSitemap.categories.some((r:{id:number;slug:string})=>r.slug==="fixture-category"));
      assert.ok(!newSitemap.tags.some((r:{slug:string})=>r.slug==="fixture-tag"));
      assert.ok(!newSitemap.authors.some((r:{id:number})=>r.id===author.id));
      const audit=await call("GET","/api/admin/seo/audit");
      assert.equal(audit.categories.find((r:{id:number})=>r.id===category.id).seo_controls.ogTitle,"Category OG");
      assert.equal(audit.forms.find((r:{id:number})=>r.id===form.id).seo_controls.metaTitle,"Form SEO title");
      assert.equal((await call("GET","/api/admin/seo/listing/tag/"+tag.id)).controls.twitterTitle,"Tag X");
      await call("PUT","/api/admin/seo/listing/tag/"+tag.id,{metaTitle:"duplicate base SEO"},400);
      const globalSchema=(await call("GET","/api/admin/seo/schema")).config;
      await call("PUT","/api/admin/seo/schema",{...globalSchema,custom_global_jsonld:"{bad json"},400);
      const customSchema=JSON.stringify({"@context":"https://schema.org","@type":"Thing",name:"Audit global entity"});
      await call("PUT","/api/admin/seo/schema",{...globalSchema,custom_global_jsonld:customSchema});
      assert.equal((await call("GET","/api/admin/seo/schema")).config.custom_global_jsonld,customSchema);
      // Empty archives stay accessible but are excluded until a published post exists.
      const emptyCategory=(await call("POST","/api/admin/categories",{name:"Empty archive",slug:"empty-archive"},201)).category;
      const emptyTag=(await call("POST","/api/admin/tags",{name:"Empty tag",slug:"empty-tag"},201)).tag;
      const archiveFeed=async()=>await call("GET","/api/public/sitemap-data");
      assert.ok(!(await archiveFeed()).categories.some((r:{slug:string})=>r.slug==="empty-archive"));
      assert.ok(!(await archiveFeed()).tags.some((r:{slug:string})=>r.slug==="empty-tag"));
      await pool.query("UPDATE posts SET category_id=$1 WHERE slug='same'",[emptyCategory.id]);
      await pool.query("INSERT INTO post_tags(post_id,tag_id) SELECT id,$1 FROM posts WHERE slug='same'",[emptyTag.id]);
      assert.ok((await archiveFeed()).categories.some((r:{slug:string})=>r.slug==="empty-archive"));
      assert.ok((await archiveFeed()).tags.some((r:{slug:string})=>r.slug==="empty-tag"));
      await pool.query("UPDATE posts SET status='draft' WHERE slug='same'");
      assert.ok(!(await archiveFeed()).categories.some((r:{slug:string})=>r.slug==="empty-archive"));
      assert.ok(!(await archiveFeed()).tags.some((r:{slug:string})=>r.slug==="empty-tag"));
      await pool.query("UPDATE posts SET status='published' WHERE slug='same'");
      const robotRules="User-agent: *\nDisallow: /blog/*\nAllow: /blog/same$\nDisallow: /category/empty-archive\nDisallow: /audit-private";
      await call("PUT","/api/admin/seo/robots",{content:robotRules});
      assert.equal((await call("GET","/api/public/robots")).content,robotRules);
      const blockedSitemap=await archiveFeed();
      assert.deepEqual(blockedSitemap.posts.map((r:{slug:string})=>r.slug),["same"]);
      assert.ok(!blockedSitemap.categories.some((r:{slug:string})=>r.slug==="empty-archive"));
      await call("PUT","/api/admin/settings",{seo_robots_index:false});
      assert.equal((await call("GET","/api/settings/public")).settings.seo_robots_index,false);
      assert.equal((await call("GET","/api/public/robots")).allowIndex,false);
      assert.equal((await call("GET","/api/public/sitemap-data")).posts.length,0);
      await call("PUT","/api/admin/settings",{seo_robots_index:true});
      assert.equal((await call("GET","/api/public/sitemap-data")).homepage,false);
      assert.ok((await call("GET","/api/public/sitemap-data")).posts.some((r:{slug:string})=>r.slug==="same"));
      const authorHeaders={authorization:"Bearer "+await signAccessToken({sub:String(author.id),name:"Author updated",email:"author-seo@test.invalid",role:"author"})};
      const authorDenied=await app.inject({method:"PUT",url:"/api/admin/seo/listing/author/"+author.id,headers:authorHeaders,payload:{metaTitle:"Unauthorized override"}});
      assert.equal(authorDenied.statusCode,403);
      await call("PUT","/api/admin/seo/listing/tag/"+tag.id,{canonicalUrl:"javascript:alert(1)"},400);
      const denied=await app.inject({method:"POST",url:"/api/admin/seo/social-image-check",payload:{urls:["http://169.254.169.254/latest"]}});
      assert.equal(denied.statusCode,401);
      const probe=await call("POST","/api/admin/seo/social-image-check",{urls:["http://169.254.169.254/latest"]});
      assert.equal(probe.results[0].status,"warning");
    } finally { await app.close(); await pool.end(); await cache.close(); }
  } finally {
    if (created) {
      if (!/^cf_seo_policy_test_[a-f0-9]{16}$/.test(dbName)) throw new Error("Unexpected test database name");
      await manager.query('DROP DATABASE "' + dbName + '" WITH (FORCE)');
    }
    await manager.end();
  }
});
