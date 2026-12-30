import assert from "node:assert/strict";
import test from "node:test";
import { readSchemaSettings, schemaSettingsInput, websiteTypes } from "../backend/src/seo-schema";
import { buildWebsiteJsonLd, buildOrganizationJsonLd, buildArticleJsonLd, validateGeneratedSchema } from "../lib/seo";
import { publicMetadata, publicContentMetadata } from "../lib/public-metadata";
import { FALLBACK_POSTS } from "../lib/fallback-data";

test("legacy schema settings retain names, logo and no social fallback",()=>{
  const s=readSchemaSettings({org_name:"Existing publisher",org_logo:"/old.svg"});
  assert.equal(buildWebsiteJsonLd(s).name,"Existing publisher");
  assert.equal(buildOrganizationJsonLd(s)["@type"],"Organization");
  assert.equal(s.default_social_image,"");
});
test("all site types produce valid publisher identity and separate website names",()=>{
  for(const website_type of websiteTypes){
    const s=schemaSettingsInput.parse({website_type,website_name:"Example Site",website_alternate_name:"ES",org_name:"Example Owner",org_logo:"/logo.png"});
    const website=buildWebsiteJsonLd(s), owner=buildOrganizationJsonLd(s);
    assert.equal(website.name,"Example Site");
    assert.equal(website.alternateName,"ES");
    assert.equal(owner.name,"Example Owner");
    const personal=["personal_blog","personal_portfolio","other_personal"].includes(website_type);
    assert.equal(owner["@type"],personal?"Person":"Organization");
    assert.match(String(personal?owner.image:owner.logo),/logo.png$/);
    assert.equal(buildArticleJsonLd(FALLBACK_POSTS[0]!,s).publisher["@type"],owner["@type"]);
    assert.deepEqual(validateGeneratedSchema(website),[]);
    assert.deepEqual(validateGeneratedSchema(owner),[]);
  }
  assert.equal(schemaSettingsInput.safeParse({default_social_image:"javascript:alert(1)"}).success,false);
});
test("global share image fills missing OG and X on every content class without overriding explicit images",()=>{
  const schemaConfig=readSchemaSettings({website_name:"Example",default_social_image:"/default.png"});
  for(const path of ["/","/blog","/category/c","/tag/t","/author/1","/forms/contact"]){
    const meta=publicMetadata({title:"Test",path,schemaConfig});
    assert.deepEqual(meta.openGraph?.images,[{url:"/default.png"}]);
    assert.deepEqual(meta.twitter?.images,["/default.png"]);
    assert.equal(meta.openGraph?.siteName,"Example");
    assert.deepEqual(publicMetadata({title:"Test",path,schemaConfig,image:"/specific.png"}).openGraph?.images,[{url:"/specific.png"}]);
  }
  for(const path of ["/page","/blog/test"]){
    const m=(content:Parameters<typeof publicContentMetadata>[0])=>publicContentMetadata(content,path,{title:"Test"},false,true,"Test",schemaConfig);
    assert.deepEqual(m({}).twitter?.images,["/default.png"]);
    assert.deepEqual(m({featured_image:"/cover.png"}).openGraph?.images,[{url:"/cover.png"}]);
    assert.deepEqual(m({og_image:"/og.png",featured_image:"/cover.png",seo_options:{twitterUseFacebook:false,twitterImage:"/x.png"}}).twitter?.images,["/x.png"]);
    assert.deepEqual(m({og_image:"/og.png",featured_image:"/cover.png"}).openGraph?.images,[{url:"/og.png"}]);
  }
});
