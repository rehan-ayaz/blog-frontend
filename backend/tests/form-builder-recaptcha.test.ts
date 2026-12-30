import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { recaptchaVersion, connectedRecaptchaVersion } from "../src/google/recaptcha-contracts.js";

const { Recaptcha } = await import("../src/google/recaptcha.js");
const { formsRoutes } = await import("../src/routes/forms.js");
const { pool } = await import("../src/db/pool.js");
const { encryptSecret } = await import("../src/utils/crypto.js");
const { emailSafeFormData } = await import("../src/utils/form-email-template.js");

const siteKey = "fixture-custom-form-site-key-123456";
const secret = "fixture-custom-form-secret-123456";

test("the field palette uses every available configured method and hides unavailable ones", () => {
  for (const version of recaptchaVersion.options) {
    const config = { siteKey, version, forms: ["newsletter" as const], available: true };
    assert.equal(connectedRecaptchaVersion(config), version);
    assert.equal(connectedRecaptchaVersion({ ...config, available: false }), undefined);
  }
  assert.equal(connectedRecaptchaVersion(null), undefined);
});

test("a saved reCAPTCHA field fails closed even when contact protection is not selected", async t => {
  let enabled = true;
  let version: "v2_checkbox" | "v2_invisible" | "v3" = "v2_checkbox";
  let verifyCount = 0;
  let checkedInvalid = false;
  t.mock.method(pool, "query", async (sql: string) => {
    if (sql.includes("SELECT * FROM forms WHERE slug")) return { rows: [{ id: 1, form_uid: "fixture", name: "Fixture", status: "published", settings: {}, notifications: {} }] };
    if (sql.includes("SELECT * FROM form_fields")) return { rows: [{ field_key: "security", type: "recaptcha", label: "Security", name: "security", visible: true, required: true }, { field_key: "email", type: "email", label: "Email", name: "email", visible: true, required: true, validation: {} }] };
    if (sql.includes("FROM google_recaptcha_settings")) return { rows: [{ enabled, version, siteKey, minimumScore: 0.5, failureAction: "retry", developmentOnly: false, forms: ["newsletter"], encrypted_secret: encryptSecret(JSON.stringify({ siteKey, secret, version })), updated_at: null }] };
    throw new Error("Unexpected query; no fixture submissions may be written");
  });
  const recaptcha = new Recaptcha(async (input, init) => {
    verifyCount++;
    assert.equal(String(input), "https://www.google.com/recaptcha/api/siteverify");
    const params = new URLSearchParams(String(init?.body));
    assert.equal(params.get("secret"), secret);
    const token = params.get("response");
    checkedInvalid = token === "invalid";
    return Response.json({ success: !checkedInvalid, hostname: "localhost", challenge_ts: new Date().toISOString(), action: "contact", score: 0.9 });
  });
  const app = Fastify();
  await app.register(formsRoutes, { recaptcha });
  try {
    const submit = (payload: object) => app.inject({ method: "POST", url: "/api/forms/fixture/submit", payload });
    assert.equal((await submit({ data: { security: "forged" } })).statusCode, 400);
    assert.equal(verifyCount, 0);
    assert.equal((await submit({ recaptchaToken: "invalid", data: {} })).statusCode, 403);
    assert.equal(checkedInvalid, true);
    // Valid verification reaches regular required-field validation, never writes fixture records.
    for (const type of ["v2_checkbox", "v2_invisible", "v3"] as const) {
      version = type;
      const response = await submit({ recaptchaToken: "fixture-valid", data: { security: "untrusted token field" } });
      assert.equal(response.statusCode, 400);
      assert.ok(response.json().fieldErrors.email);
      assert.equal(response.json().fieldErrors.security, undefined);
    }
    enabled = false;
    assert.equal((await submit({ recaptchaToken: "fixture-valid", data: {} })).statusCode, 503);
    assert.equal(verifyCount, 4);
    assert.deepEqual(emailSafeFormData([{ type: "recaptcha", name: "security", label: "Security" }], { security: "never-email" }), {});
  } finally { await app.close(); }
  const notConfigured = Fastify();
  await notConfigured.register(formsRoutes);
  try {
    const res = await notConfigured.inject({ method: "POST", url: "/api/forms/fixture/submit", payload: { data: {} } });
    assert.equal(res.statusCode, 503);
  } finally { await notConfigured.close(); }
});
