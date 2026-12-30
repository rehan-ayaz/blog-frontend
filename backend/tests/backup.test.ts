import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { decodeBackup, digest, encodeBackup, isBackupPath, validatePayload, orderTables, type Backup } from "../src/backup-format.js";


const passphrase = "fixture-backup-passphrase-only";
function example(): Backup {
  const file = Buffer.from("source");
  return { format:"contentflow-backup-v1",createdAt:new Date().toISOString(),schemaHash:"a".repeat(64),
    tables:[{name:"users",count:1,rows:'[{"id":9007199254740993,"role":"admin"}]'}],sequences:[],
    source:[{path:"app/page.tsx",bytes:file.length,sha256:digest(file),data:file.toString("base64")}] };
}

test("encrypted archive round trips losslessly and rejects wrong passphrases or tampering", async () => {
  const input = example(), archive = await encodeBackup(input,passphrase);
  assert.ok(!archive.includes(Buffer.from(input.tables[0]!.rows)));
  assert.deepEqual(await decodeBackup(archive,passphrase),input);
  await assert.rejects(decodeBackup(archive,"wrong-passphrase-12345"));
  const damaged = Buffer.from(archive); damaged[damaged.length-1] ^= 1;
  await assert.rejects(decodeBackup(damaged,passphrase));
  await assert.rejects(decodeBackup(Buffer.from("not a backup"),passphrase));
});
test("source path, duplicate entries, file hash and row-count validation fail closed", () => {
  assert.equal(isBackupPath("app/page.tsx"),true); assert.equal(isBackupPath("backend/src/db/schema.sql"),true);
  for (const p of ["../.env","app/../../.env","public/.env","public/secret.json","app/credentials.json","app/a\\b","C:/bad.ts","app/node_modules/a.js"]) assert.equal(isBackupPath(p),false,p);
  const bad=example(); bad.source[0]!.path="app/../../private.txt";assert.throws(()=>validatePayload(bad));
  const corrupt=example();corrupt.source[0]!.data="AAAA";assert.throws(()=>validatePayload(corrupt));
  const duplicate=example();duplicate.tables.push(duplicate.tables[0]!);assert.throws(()=>validatePayload(duplicate));
  const wrongCount=example();wrongCount.tables[0]!.count=2;assert.throws(()=>validatePayload(wrongCount));
});

test("historical archives with retired deployment metadata remain readable without installing it", async () => {
  const input = example();
  const content = Buffer.from('{"framework":"nextjs"}');
  input.source.push({path:"vercel.json",bytes:content.length,sha256:digest(content),data:content.toString("base64")});
  const archive = await encodeBackup(input, passphrase);
  assert.deepEqual(await decodeBackup(archive, passphrase), input);
});
test("dependency ordering preserves parents and rejects unsupported cycles", () => {
  assert.deepEqual(orderTables(["child","parent"],[{child:"child",parent:"parent"}]),["parent","child"]);
  assert.deepEqual(orderTables(["self"],[{child:"self",parent:"self"}]),["self"]);
  assert.throws(()=>orderTables(["a","b"],[{child:"a",parent:"b"},{child:"b",parent:"a"}]));
  assert.throws(()=>orderTables(["a"],[{child:"a",parent:"outside"}]));
});

// The runner strips all live credentials. Only its explicit local fixture
// mode may connect to a loopback PostgreSQL instance, creating a unique DB.
const base = new URL(process.env.DATABASE_URL ?? "postgresql://fixture:fixture@127.0.0.1:1/security_fixture");
const local = process.env.CONTENTFLOW_TEST_LOCAL_FIXTURES === "1" && ["localhost","127.0.0.1","[::1]"].includes(base.hostname);
test("disposable PostgreSQL: backup, import, export, safety restore, failed restore rollback, permissions, delete", {skip:!local}, async (t) => {
  const name = "cf_backup_test_" + randomUUID().replace(/-/g,"").slice(0,16);
  const adminUrl = new URL(base);adminUrl.pathname="/postgres";
  const manager = new Client({connectionString:adminUrl.href});await manager.connect();
  let created=false;
  try {
    await manager.query('CREATE DATABASE "'+name+'"');created=true;
    base.pathname="/"+name;
    Object.assign(process.env,{DATABASE_URL:base.href,CONTENTFLOW_USE_HOSTED_DATABASE:"false",NEXT_PUBLIC_SITE_URL:"http://127.0.0.1:9"});
    const { pool } = await import("../src/db/pool.js");
    assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name,name,"Refuse to migrate or test outside the unique disposable database");
    const { runMigrations } = await import("../src/db/migrate.js");
    const { backupRoutes } = await import("../src/routes/backup.js");
    const { signAccessToken } = await import("../src/utils/crypto.js");
    const { default:Fastify } = await import("fastify");
    const { default:cookie } = await import("@fastify/cookie");
    const app=Fastify();await app.register(cookie);await app.register(backupRoutes);
    try {
      await runMigrations();
      const admin=(await pool.query("INSERT INTO users(name,email,password_hash,role) VALUES ('Fixture administrator','admin@test.invalid','fixture','admin') RETURNING id")).rows[0].id;
      const editor=(await pool.query("INSERT INTO users(name,email,password_hash,role) VALUES ('Fixture editor','editor@test.invalid','fixture','editor') RETURNING id")).rows[0].id;
      const token=async(id:number,role:string)=>({authorization:"Bearer "+await signAccessToken({sub:String(id),name:"Fixture",email:role+"@test.invalid",role})});
      const headers=await token(admin,"admin");
      const endpoint="/api/admin/backup";
      const call=async(method:"GET"|"POST"|"PATCH"|"DELETE",url:string,payload?:object,expected=200)=>{
        const response=await app.inject({method,url,headers,payload});assert.equal(response.statusCode,expected,response.body.slice(0,300));return response;
      };
      const post=(await pool.query("INSERT INTO posts(title,slug,status,content_html) VALUES ('Original','backup-fixture','published','original body') RETURNING id")).rows[0].id;
      await pool.query("INSERT INTO settings(key,value) VALUES ('backup_fixture','{\"value\":1}')");
      const media=(await pool.query("INSERT INTO media(name,url,type) VALUES ('fixture.bin','/api/media/files/fixture','document') RETURNING id")).rows[0].id;
      const binary=Buffer.from([0,1,2,255]);
      await pool.query("INSERT INTO media_file_contents(id,media_id,mime_type,content,owner_id,scan_verified_at) VALUES ($1,$2,'application/octet-stream',$3,$4,now())",[randomUUID(),media,binary,String(admin)]);
      assert.equal((await app.inject({url:endpoint})).statusCode,401);
      assert.equal((await app.inject({url:endpoint,headers:await token(editor,"editor")})).statusCode,403);
      const record=(await call("POST",endpoint+"/create",{passphrase},201)).json();
      assert.ok(record.id);
      const exported=await call("GET",endpoint+"/"+record.id+"/export");
      assert.match(String(exported.headers["content-disposition"]),/\.cfbackup/);
      const exportedParts: Buffer[] = [];
      for (let offset=0; offset<exported.rawPayload.length;) {
        const part=(await call("GET",endpoint+"/"+record.id+"/export-chunk?offset="+offset)).rawPayload;
        assert.ok(part.length>0&&part.length<=2*1024*1024);
        exportedParts.push(part); offset+=part.length;
      }
      assert.deepEqual(Buffer.concat(exportedParts),exported.rawPayload);
      const decoded=await decodeBackup(exported.rawPayload,passphrase);
      assert.ok(decoded.tables.some(row=>row.name==="media_file_contents"&&row.count===1));
      assert.ok(decoded.source.some(row=>row.path==="app/layout.tsx"));
      const importedFile=exported.rawPayload;
      const upload=(await call("POST",endpoint+"/import/start",{size:importedFile.length},201)).json().id;
      let offset=0;
      for(;offset<importedFile.length;){
        const part=importedFile.subarray(offset,offset+512*1024);
        const chunk=(await call("PATCH",endpoint+"/import/"+upload,{offset,data:part.toString("base64")})).json();
        assert.equal(chunk.received,offset+part.length);offset=chunk.received;
      }
      const imported=(await call("POST",endpoint+"/import/"+upload+"/finish",{passphrase},201)).json();
      assert.equal(imported.kind,"imported");
      await pool.query("UPDATE posts SET title='Changed' WHERE id=$1",[post]);
      await pool.query("UPDATE settings SET value='{\"value\":2}' WHERE key='backup_fixture'");
      await pool.query("UPDATE media_file_contents SET content=$1 WHERE media_id=$2",[Buffer.from([42]),media]);
      await call("POST",endpoint+"/"+record.id+"/restore",{passphrase:"wrong-passphrase-12345",confirmed:true},400);
      assert.equal((await pool.query("SELECT title FROM posts WHERE id=$1",[post])).rows[0].title,"Changed");
      // A syntactically valid archive with an orphaned FK must fail inside the
      // restore transaction, preserving the modified live fixture state.
      const invalid=structuredClone(decoded);
      const postTable=invalid.tables.find(row=>row.name==="posts")!;
      const invalidRows=JSON.parse(postTable.rows) as Array<{category_id:number|null}>;
      invalidRows[0]!.category_id=2147483647;
      postTable.rows=JSON.stringify(invalidRows);
      const invalidArchive=await encodeBackup(invalid,passphrase);
      const { importBackup } = await import("../src/backup-service.js");
      const invalidRecord=await importBackup(invalidArchive,passphrase,String(admin));
      const historyBefore=(await call("GET",endpoint)).json().history.length;
      await call("POST",endpoint+"/"+invalidRecord.id+"/restore",{passphrase,confirmed:true},503);
      assert.equal((await pool.query("SELECT title FROM posts WHERE id=$1",[post])).rows[0].title,"Changed");
      assert.equal((await call("GET",endpoint)).json().history.length,historyBefore,"Failed restore must roll back the replacement and uncommitted safety record");
      const restored=(await call("POST",endpoint+"/"+imported.id+"/restore",{passphrase,confirmed:true})).json();
      assert.ok(restored.safetyBackupId);
      assert.equal((await pool.query("SELECT title FROM posts WHERE id=$1",[post])).rows[0].title,"Original");
      assert.deepEqual((await pool.query("SELECT value FROM settings WHERE key='backup_fixture'")).rows[0].value,{value:1});
      assert.deepEqual((await pool.query("SELECT content FROM media_file_contents WHERE media_id=$1",[media])).rows[0].content,binary);
      const safety=(await call("GET",endpoint+"/"+restored.safetyBackupId+"/export")).rawPayload;
      const safetyDecoded=await decodeBackup(safety,passphrase);
      assert.match(safetyDecoded.tables.find(r=>r.name==="posts")!.rows,/"Changed"/);
      const next=(await pool.query("INSERT INTO posts(title,slug) VALUES ('After','after-restore') RETURNING id")).rows[0].id;
      assert.ok(next>post);
      await call("DELETE",endpoint+"/"+record.id,{confirmed:true});
      await call("GET",endpoint+"/"+record.id+"/export",undefined,404);
      assert.ok((await call("GET",endpoint)).json().history.some((row:{kind:string})=>row.kind==="safety"));
    } finally { await app.close();await pool.end(); }
  } finally {
    if(created) { await manager.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()",[name]);await manager.query('DROP DATABASE "'+name+'"'); }
    await manager.end();
  }
});
