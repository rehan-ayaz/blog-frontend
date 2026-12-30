import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { config, middleware } from "../middleware";
import nextConfig from "../next.config";
import { documentSecurityPolicy, isAdminDocument, isAdminNavigation } from "../lib/content-security-policy";

function directives(policy: string) {
  return Object.fromEntries(policy.split(";").map(value => {
    const [name, ...tokens] = value.trim().split(/\s+/);
    return [name, tokens];
  })) as Record<string, string[]>;
}

test("production admin CSP permits nonce-trusted scripts only, keeps editor and reCAPTCHA features", () => {
  const policy = directives(documentSecurityPolicy({
    nonce: "YWJjMTIz", development: false, admin: true,
    configuredOrigin: "https://api.example.test"
  }));
  const script = policy["script-src"];
  assert.ok(script, "script-src must be defined");
  assert.ok(script.includes("'nonce-YWJjMTIz'"));
  assert.ok(script.includes("'strict-dynamic'"));
  assert.ok(!script.includes("'unsafe-inline'"));
  assert.ok(!script.includes("'unsafe-eval'"));
  assert.ok(!script.includes("https:"));
  assert.ok(script.includes("https://www.gstatic.com/recaptcha/"));
  assert.deepEqual(policy["script-src-attr"], ["'none'"]);
  assert.deepEqual(policy["worker-src"], ["'self'", "blob:"]);
  assert.ok(policy["style-src"]!.includes("'unsafe-inline'"));
  assert.ok(policy["img-src"]!.includes("blob:"));
  assert.ok(policy["media-src"]!.includes("https:"));
  assert.ok(policy["frame-src"]!.includes("https://www.google.com/recaptcha/"));
  assert.ok(policy["frame-src"]!.includes("https://www.youtube-nocookie.com"));
  assert.ok(policy["frame-src"]!.includes("https://api.example.test"));
  assert.ok(policy["connect-src"]!.includes("https://api.example.test"));
  assert.ok(!policy["connect-src"]!.includes("https:"));
  assert.deepEqual(policy["object-src"], ["'none'"]);
  assert.deepEqual(policy["base-uri"], ["'none'"]);
  assert.deepEqual(policy["frame-ancestors"], ["'self'"]);
  assert.deepEqual(policy["form-action"], ["'self'"]);
});

test("dev eval/HMR and configured loopback work without broadening production", () => {
  const dev = directives(documentSecurityPolicy({
    nonce:"YWJj", development:true, admin:true, configuredOrigin:"http://127.0.0.1:4001"
  }));
  assert.ok(dev["script-src"]!.includes("'unsafe-eval'"));
  assert.ok(!dev["script-src"]!.includes("'unsafe-inline'"));
  assert.ok(dev["connect-src"]!.includes("http://127.0.0.1:4001"));
  for (const configuredOrigin of [
    "http://127.0.0.1:4001", "https://evil.example.test/path",
    "https://user@evil.example.test", "https://evil.example.test/?x=2",
    "https://evil.example.test; script-src *"
  ]) {
    const production = directives(documentSecurityPolicy({nonce:"YWJj", development:false, admin:true, configuredOrigin}));
    assert.ok(!production["connect-src"]!.some(source => /evil\.example\.test|127\.0\.0\.1/.test(source)));
  }
  assert.throws(() => documentSecurityPolicy({nonce:"invalid'; script-src *", development:false, admin:true}), /Invalid CSP nonce/);
});

test("production public policy excludes loopback connections and includes Google integrations", () => {
  const actual=documentSecurityPolicy({nonce:"YWJj", development:false, admin:false});
  assert.equal(actual, [
    "default-src 'self'",
    "script-src 'nonce-YWJj' 'strict-dynamic' 'self' https://www.googletagmanager.com https://*.googlesyndication.com https://*.g.doubleclick.net https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https: http:",
    "font-src 'self' data:",
    "connect-src 'self' https:",
    "frame-src 'self' https:",
    "object-src 'none'", "base-uri 'none'", "frame-ancestors 'self'", "form-action 'self'"
  ].join("; "));
});

test("configurable public navigation switches documents on any admin destination", () => {
  for (const href of ["/admin", "/cf-panel?next=x", "/admin/login?next=x", "https://example.test/admin/seo", "/%61dmin/posts"]) assert.ok(isAdminNavigation(href), href);
  for (const href of ["/", "/admin-assets/images/logo.png", "/blog/admin", "mailto:someone@example.test"]) assert.equal(isAdminNavigation(href), false, href);
});

test("middleware covers all admin documents, not backend APIs or static admin assets", () => {
  for (const url of ["/cf-panel","/cf-admin","/admin","/admin/login","/admin/register","/admin/seo","/admin/media/1","/admin/ai-studio"]) {
    assert.equal(isAdminDocument(url), true);
    assert.ok(unstable_doesMiddlewareMatch({ config, url }), url);
  }
  for (const url of ["/api/admin/settings","/_next/static/chunk.js","/admin-assets/images/auth-img1.png"]) {
    assert.equal(isAdminDocument(url), false);
    assert.equal(unstable_doesMiddlewareMatch({ config, url }), false, url);
  }
  assert.ok(unstable_doesMiddlewareMatch({ config, url:"/blog/test" }));
});

test("middleware generates a unique matching request/response nonce, and private admin pages are not cached", async () => {
  const first = await middleware(new NextRequest("http://localhost:3000/cf-panel", {
    headers:{"x-nonce":"client-supplied", "Content-Security-Policy":"script-src *"}
  }));
  const second = await middleware(new NextRequest("http://localhost:3000/admin/seo"));
  const policy = first.headers.get("content-security-policy") ?? "";
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
  assert.ok(nonce && nonce !== "client-supplied");
  assert.equal(first.headers.get("x-middleware-request-x-nonce"), nonce);
  assert.equal(first.headers.get("x-middleware-request-content-security-policy"), policy);
  assert.notEqual(second.headers.get("content-security-policy"), policy);
  assert.match(first.headers.get("cache-control") ?? "", /private.*no-store/);
  assert.equal((await middleware(new NextRequest("http://localhost:3000/admin/ai-studio"))).status,404);
});

test("Next static security headers cannot override the document nonce policy", async () => {
  const all = await nextConfig.headers!();
  const headerKeys = all.flatMap(route => route.headers.map(header => header.key.toLowerCase()));
  for (const key of ["x-frame-options","x-content-type-options","referrer-policy","permissions-policy"]) assert.ok(headerKeys.includes(key));
  assert.ok(!headerKeys.includes("content-security-policy"));
});
