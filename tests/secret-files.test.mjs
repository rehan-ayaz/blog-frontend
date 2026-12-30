import assert from "node:assert/strict";
import test from "node:test";
import { forbiddenSecretPath, sampleIssues, hasProviderToken } from "../scripts/check-secret-files.mjs";

test("private dotenv and credential paths are blocked at any depth, examples allowed", () => {
  for (const file of [".env","backend/.env.local","nested/.env.production","x/.envrc","x/.envbackup","backend/.vercel/project.json","foo/private.key","db.dump","service-account-data.json","nested/.npmrc"]) assert.equal(forbiddenSecretPath(file),true,file);
  for (const file of [".env.example","backend/.env.example","README.md","src/site-config.ts","package.json"]) assert.equal(forbiddenSecretPath(file),false,file);
});
test("examples may use blank secret placeholders and loopback URLs, not hidden actual secrets", () => {
  assert.deepEqual(sampleIssues("JWT_ACCESS_SECRET=\nDATABASE_URL=postgresql://postgres:password@localhost:5433/db\nREDIS_URL=redis://127.0.0.1:6379\n"),[]);
  assert.equal(sampleIssues("JWT_ACCESS_SECRET=nonplaceholder-value\nDATABASE_URL=postgresql://user:password@foreign.example/db\nNEXT_PUBLIC_PRIVATE_TOKEN=\n").length,3);
});
test("credential-like source text is detected without echoing it", () => {
  assert.equal(hasProviderToken("ghp_"+"a".repeat(35)),true);
  assert.equal(hasProviderToken("vercel_blob_rw_"+"b".repeat(45)),true);
  assert.equal(hasProviderToken("process.env.REVALIDATE_SECRET"),false);
});
test("database and cache credentials must not be NEXT_PUBLIC variables", () => {
  assert.equal(sampleIssues("NEXT_PUBLIC_DATABASE_URL=\nNEXT_PUBLIC_REDIS_URL=\nNEXT_PUBLIC_DATABASE_SSL_CA=\n").length,3);
});