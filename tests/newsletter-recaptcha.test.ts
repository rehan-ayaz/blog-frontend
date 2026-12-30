import assert from "node:assert/strict";
import test from "node:test";
import {inlineRecaptchaMode,requestInlineRecaptchaToken} from "../components/public/recaptcha";
import type {RecaptchaSiteConfig} from "../backend/src/google/recaptcha-contracts";
const config:RecaptchaSiteConfig={siteKey:"fixture-only-site-key-for-test",forms:["newsletter"],available:true,version:"v2_checkbox"};
test("newsletter v2 verification is inline and fails closed on missing or stale token",async()=>{
  assert.equal(inlineRecaptchaMode(config,"newsletter"),"checkbox");
  await assert.rejects(requestInlineRecaptchaToken(config,"newsletter",null),/Complete the reCAPTCHA/);
  await assert.rejects(requestInlineRecaptchaToken(config,"newsletter",{siteKey:"different",token:"x"}),/Complete the reCAPTCHA/);
  assert.equal(await requestInlineRecaptchaToken(config,"newsletter",{siteKey:config.siteKey,token:"fixture-token"}),"fixture-token");
  assert.equal(await requestInlineRecaptchaToken(config,"comment",null),undefined);
  await assert.rejects(requestInlineRecaptchaToken({...config,available:false},"newsletter",null),/temporarily unavailable/);
});
