import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { qaRoutes } from "../src/routes/qa.js";
import { sanitizeQaLog } from "../src/qa-providers.js";
import { pool } from "../src/db/pool.js";
import { signAccessToken } from "../src/utils/crypto.js";

test("QA routes require active admin, reject arbitrary commands and fail closed without configured runner/providers",async t=>{
 const app=Fastify();await app.register(cookie);await app.register(qaRoutes);
 const original=pool.query;
 t.after(async()=>{pool.query=original;await app.close()});
 pool.query=(async(_sql:unknown,values:unknown[])=>({rows:[{name:"Fixture",email:"fixture@example.invalid",role:values[0]==="1"?"admin":"editor"}]})) as typeof pool.query;
 const auth=async(id:string,role:string)=>({authorization:"Bearer "+await signAccessToken({sub:id,name:"Fixture",email:"fixture@example.invalid",role})});
 const admin=await auth("1","admin"),editor=await auth("2","editor");
 assert.equal((await app.inject({url:"/api/admin/qa/status"})).statusCode,401);
 assert.equal((await app.inject({url:"/api/admin/qa/status",headers:editor})).statusCode,403);
 const config=await app.inject({url:"/api/admin/qa/status",headers:admin});
 assert.equal(config.statusCode,200);assert.equal(config.json().local.enabled,false);assert.equal(config.headers["cache-control"],"no-store");
 assert.equal((await app.inject({method:"POST",url:"/api/admin/qa/runs",headers:admin,payload:{suite:"cors",command:"whoami"}})).statusCode,400);
 assert.equal((await app.inject({method:"POST",url:"/api/admin/qa/runs",headers:admin,payload:{suite:"cors"}})).statusCode,503);
 assert.equal((await app.inject({url:"/api/admin/qa/runs/not-a-report",headers:admin})).statusCode,404);
 assert.deepEqual((await app.inject({url:"/api/admin/qa/runs",headers:admin})).json().items,[]);
 assert.equal((await app.inject({url:"/api/admin/qa/github/runs",headers:admin})).statusCode,503);
 assert.equal((await app.inject({url:"/api/internal/qa/release-readiness"})).statusCode,404);
});
test("QA logs redact credential-shaped values",()=>{
 const text=sanitizeQaLog("Authorization: Bearer fakefixture password=fixturepass postgresql://fixture:secret@host/db");
 assert.ok(!text.includes("fakefixture")&&!text.includes("fixturepass")&&!text.includes("secret@"));
});

