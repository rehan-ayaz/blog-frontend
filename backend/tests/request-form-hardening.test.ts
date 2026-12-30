import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { requestAllowed, registerRequestSecurity } from "../src/plugins/request-security.js";
import { validateSubmittedValue, isSafeFieldPattern, safeFormRedirect, fieldNameSchema, savedDefault } from "../src/form-validation.js";
test("cookie mutations need a trusted origin or explicit browser proof", () => {
  const origins = new Set(["https://fixture.example"]);
  const req = {method:"POST",url:"/api/admin/posts",headers:{cookie:"cf_access_token=fixture"}};
  assert.equal(requestAllowed(req,origins),false);
  assert.equal(requestAllowed({...req,headers:{...req.headers,origin:"https://evil.example"}},origins),false);
  assert.equal(requestAllowed({...req,headers:{...req.headers,origin:"https://fixture.example"}},origins),true);
  assert.equal(requestAllowed({...req,headers:{...req.headers,"x-contentflow-csrf":"1"}},origins),true);
  assert.equal(requestAllowed({...req,headers:{...req.headers,"sec-fetch-site":"cross-site","x-contentflow-csrf":"1"}},origins),false);
});
test("bounded request and redacted server errors", async () => {
  const app = Fastify({bodyLimit:100});
  registerRequestSecurity(app,["https://fixture.example"]);
  app.post("/test",async () => { throw new Error("internal fixture secret"); });
  try {
    assert.equal((await app.inject({method:"POST",url:"/test",headers:{cookie:"cf_access_token=fixture"}})).statusCode,403);
    const failed = await app.inject({method:"POST",url:"/test",payload:{a:"x"}});
    assert.equal(failed.statusCode,500);
    assert.doesNotMatch(failed.body,/internal fixture secret/);
    assert.equal((await app.inject({method:"POST",url:"/test",payload:{a:"x".repeat(200)}})).statusCode,413);
  } finally { await app.close(); }
});
test("saved form policy validates choices, ranges, dates, regex, password and redirect", () => {
  const field = {label:"Test",name:"test",type:"select",options:[{label:"One",value:"one"}]};
  assert.equal(validateSubmittedValue(field,"one",true).ok,true);
  assert.equal(validateSubmittedValue(field,"admin",true).ok,false);
  assert.equal(validateSubmittedValue({...field,type:"number",validation:{max_value:10}},"11",true).ok,false);
  assert.equal(validateSubmittedValue({...field,type:"date"},"2026-02-31",true).ok,false);
  assert.equal(validateSubmittedValue({...field,type:"email"},"not-email",true).ok,false);
  assert.equal(validateSubmittedValue({...field,type:"url"},"javascript:alert(1)",true).ok,false);
  assert.equal(validateSubmittedValue({...field,type:"password"},"test",false).ok,false);
  assert.equal(isSafeFieldPattern("^(a+)+$"),false);
  assert.equal(isSafeFieldPattern("^[0-9]{4}$"),true);
  assert.equal(fieldNameSchema.safeParse("__proto__").success,false);
  assert.equal(safeFormRedirect("//evil.example"),"");
  assert.equal(savedDefault({...field,default_value:"server"}),"server");
});
