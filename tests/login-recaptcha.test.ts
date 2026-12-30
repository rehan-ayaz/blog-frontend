import test from "node:test";
import assert from "node:assert/strict";
import { loginRecaptchaMode, requestLoginRecaptchaToken } from "../components/public/recaptcha";
import type { RecaptchaSiteConfig } from "../backend/src/google/recaptcha-contracts";

const siteKey="fixture-checkbox-public-key-123456";
const checkbox:RecaptchaSiteConfig={siteKey,version:"v2_checkbox",forms:["login"],available:true};
test("login only shows a checkbox for available login-specific v2 checkbox protection",()=>{
 assert.equal(loginRecaptchaMode(null),"off");
 assert.equal(loginRecaptchaMode({...checkbox,forms:["contact"]}),"off");
 assert.equal(loginRecaptchaMode({...checkbox,available:false}),"unavailable");
 assert.equal(loginRecaptchaMode(checkbox),"checkbox");
 for(const version of ["v2_invisible","v3","enterprise"] as const)assert.equal(loginRecaptchaMode({...checkbox,version}),"automatic");
});
test("login accepts only the current inline checkbox token and never creates a modal",async()=>{
 assert.equal(await requestLoginRecaptchaToken(null,null),undefined);
 assert.equal(await requestLoginRecaptchaToken({...checkbox,forms:["signup"]},null),undefined);
 await assert.rejects(requestLoginRecaptchaToken({...checkbox,available:false},{siteKey,token:"fixture-token"}),/temporarily unavailable/);
 await assert.rejects(requestLoginRecaptchaToken(checkbox,null),/Complete the reCAPTCHA checkbox/);
 await assert.rejects(requestLoginRecaptchaToken(checkbox,{siteKey,token:""}),/Complete the reCAPTCHA checkbox/);
 await assert.rejects(requestLoginRecaptchaToken(checkbox,{siteKey:"another-fixture-key",token:"fixture-token"}),/Complete the reCAPTCHA checkbox/);
 // No window/document exist in this unit test: a modal/script render would throw.
 assert.equal(await requestLoginRecaptchaToken(checkbox,{siteKey,token:"fixture-token"}),"fixture-token");
});

