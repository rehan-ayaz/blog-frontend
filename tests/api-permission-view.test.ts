import test from "node:test";
import assert from "node:assert/strict";
import { normalizePermissions, permissionView, togglePermission } from "../components/admin/api-permission-view";
import { canWritePostFields, postFieldCatalog, postFieldPermissions, projectPostResponse } from "../backend/src/utils/cms-post-fields";

const actions=["posts:read","posts:create","posts:update","posts:update-live","posts:publish","posts:delete","media:read"];
const view=permissionView({permissions:[...actions,...postFieldPermissions,"posts:read"],actionPermissions:[...actions,"posts:read"],postFields:[...postFieldCatalog,postFieldCatalog[0]]});

test("every available permission is shown only once in the picker and test list",()=>{
  const values=view.options.flatMap(group=>group.items.map(item=>item.value));
  assert.equal(values.length,new Set(values).size);
  assert.deepEqual(new Set(values),new Set(view.available));
  assert.equal(view.fieldGroups.flatMap(group=>group.fields).length,postFieldCatalog.length);
});
test("select all and clear all round-trip the existing scope format",()=>{
  assert.deepEqual(normalizePermissions(view.available,view.allowed),view.available);
  assert.deepEqual(normalizePermissions([],view.allowed),[]);
});
test("field selection respects parent actions and matches what the backend enforces",()=>{
  const meta="posts:fields:write:meta_title";
  assert.deepEqual(togglePermission([],meta,true,view.allowed),[]);
  const selected=togglePermission(["posts:update"],meta,true,view.allowed);
  assert.equal(canWritePostFields(selected,{meta_title:"Allowed"}),true);
  assert.equal(canWritePostFields(selected,{meta_title:"Not saved",content_html:"Not allowed"}),false);
  assert.deepEqual(togglePermission(selected,"posts:update",false,view.allowed),[]);
  const read=togglePermission(["posts:read"],"posts:fields:read:meta_title",true,view.allowed);
  assert.deepEqual(projectPostResponse({post:{id:4,meta_title:"Visible",content_html:"Not selected"}},read,false),{post:{id:4,meta_title:"Visible"}});
});
