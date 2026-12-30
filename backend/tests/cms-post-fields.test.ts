import test from "node:test";
import assert from "node:assert/strict";
import {canWritePostFields, postFieldCatalog, postFieldOptions, postFieldPermissions, projectPostResponse} from "../src/utils/cms-post-fields.js";

test("a Post SEO key can write only its selected fields, as one atomic permission decision",()=>{
  const g=["posts:update","posts:fields:write:meta_title","posts:fields:write:meta_description"];
  assert.equal(canWritePostFields(g,{meta_title:"Title",meta_description:"Summary"}),true);
  assert.equal(canWritePostFields(g,{meta_title:"Title",content_html:"Not authorized"}),false);
  assert.equal(canWritePostFields(g,{status:"published"}),false);
  assert.equal(canWritePostFields(["posts:update"],{meta_title:"No field grant"}),false);
});

test("post replies and receipts expose only requested fields and safe identifiers",()=>{
  const post={id:7,title:"Hidden",meta_title:"Allowed",content_html:"Hidden",internal_data:"Hidden"};
  const g=["posts:read","posts:fields:read:meta_title"];
  assert.deepEqual(projectPostResponse({post},g,false),{post:{id:7,meta_title:"Allowed"}});
  assert.deepEqual(projectPostResponse({post},["posts:update"],true),{post:{id:7}});
  assert.deepEqual(projectPostResponse({items:[post],page:1,limit:10,total:1,counts:{draft:1}},g,false),
    {items:[{id:7,meta_title:"Allowed"}],page:1,limit:10,total:1});
});
test("options and aliases share the same permission catalog",()=>{
  assert.equal(new Set(postFieldPermissions).size,postFieldPermissions.length);
  assert.equal(postFieldCatalog.filter(f=>f.group==="SEO").length,13);
  assert.deepEqual(postFieldOptions("robots_meta").options,["index,follow","noindex,follow","noindex,nofollow"]);
  assert.equal(canWritePostFields(["posts:fields:write:featured_image"],{featured_media_id:2}),true);
  assert.equal(canWritePostFields(["posts:fields:write:featured_image"],{og_media_id:2}),false);
  assert.equal(canWritePostFields(["posts:fields:write:og_image"],{og_media_id:2}),true);
});
