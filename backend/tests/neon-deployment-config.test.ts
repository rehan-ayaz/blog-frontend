import {test} from "node:test";
import assert from "node:assert/strict";
import {parseEnvironment} from "../src/config/env.js";

const base={
  NODE_ENV:"production", DATABASE_URL:"postgresql://local:fixture@127.0.0.1:5433/local",
  NEXT_PUBLIC_SITE_URL:"https://example.test", JWT_ACCESS_SECRET:"a".repeat(64),JWT_REFRESH_SECRET:"b".repeat(64),
  COOKIE_SECRET:"c".repeat(64),SESSION_SECRET:"d".repeat(64),ENCRYPTION_KEY:"e".repeat(64),
  TOKEN_ENCRYPTION_KEY:"f".repeat(64),REVALIDATE_SECRET:"r".repeat(32)
};
const neon={...base,CONTENTFLOW_USE_HOSTED_DATABASE:"true",CONTENTFLOW_HOSTED_DATABASE_URL:"supabase-legacy-placeholder",
  CONTENTFLOW_NEON_DATABASE_URL:"postgresql://dbowner:fixture@ep-target-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=verify-full&channel_binding=require",
  CONTENTFLOW_NEON_ENCRYPTION_KEY:"1".repeat(64),CONTENTFLOW_NEON_TOKEN_ENCRYPTION_KEY:"2".repeat(64),
  CONTENTFLOW_NEON_SESSION_EPOCH:"fixture-20261223-cutover"
};
test("explicit Neon mode keeps old hosted secrets intact and uses restored data keys",()=>{
  const result=parseEnvironment(neon);
  assert.equal(result.DATABASE_URL,neon.CONTENTFLOW_NEON_DATABASE_URL);
  assert.equal(result.ENCRYPTION_KEY,neon.CONTENTFLOW_NEON_ENCRYPTION_KEY);
  assert.equal(result.TOKEN_ENCRYPTION_KEY,neon.CONTENTFLOW_NEON_TOKEN_ENCRYPTION_KEY);
  for(const key of ["JWT_ACCESS_SECRET","JWT_REFRESH_SECRET","COOKIE_SECRET","SESSION_SECRET"] as const) {
    assert.notEqual(result[key],base[key]);
    assert.equal(result[key],parseEnvironment(neon)[key]);
  }
  assert.equal(parseEnvironment(base).DATABASE_URL,base.DATABASE_URL);
});
test("Neon cutover rejects non-Neon hosts, insecure TLS and missing keys",()=>{
  for(const uri of ["postgresql://db:fixture@evil.example/neondb?sslmode=verify-full",
    neon.CONTENTFLOW_NEON_DATABASE_URL.replace("verify-full","require"),
    neon.CONTENTFLOW_NEON_DATABASE_URL+"&sslrootcert=bad"])assert.throws(()=>parseEnvironment({...neon,CONTENTFLOW_NEON_DATABASE_URL:uri}),/Invalid Neon/);
  assert.throws(()=>parseEnvironment({...neon,CONTENTFLOW_NEON_ENCRYPTION_KEY:""}),/Missing Neon/);
  assert.throws(()=>parseEnvironment({...neon,CONTENTFLOW_NEON_SESSION_EPOCH:""}),/Missing Neon/);
});
