import { StringDecoder } from "node:string_decoder";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const root = fileURLToPath(new URL("../", import.meta.url));
const base = path.resolve(root, ".contentflow-verification", "qa");
const suites = JSON.parse(fs.readFileSync(path.join(root, "backend/src/qa-suites.json"), "utf8"));
const steps = {
  "synthetic-all": ["Complete synthetic regression", ["--all"]],
  "secret-files": ["Secret-file security", "secrets"],
  "auth": ["Authentication and authorization", ["backend/tests/auth-refresh.test.ts","backend/tests/auth-rate-limits.test.ts","backend/tests/password-policy.test.ts","backend/tests/security-device.test.ts","backend/tests/security-audit-enrichment.test.ts"]],
  "auth-db": ["Disposable PostgreSQL authentication", ["backend/tests/auth-refresh.test.ts"], {CONTENTFLOW_TEST_AUTH_DB:"1"}],
  "posts-db": ["Disposable API / posts CRUD", ["backend/tests/cms-api-management.test.ts"], {CONTENTFLOW_TEST_API_FIXTURE:"1"}],
  "revisions-db": ["Disposable page revisions", ["backend/tests/page-revisions.test.ts"], {CONTENTFLOW_TEST_LOCAL_FIXTURES:"1"}],
  "media-db": ["Disposable PostgreSQL media and forms", ["backend/tests/database-media.test.ts"], {CONTENTFLOW_TEST_LOCAL_FIXTURES:"1"}],
  "newsletter-db": ["Disposable newsletter delivery and consent", ["backend/tests/newsletter-campaigns.test.ts"], {CONTENTFLOW_TEST_LOCAL_FIXTURES:"1"}],
  "optimizer-db": ["Disposable PostgreSQL maintenance", ["backend/tests/database-optimizer.test.ts"], {CONTENTFLOW_TEST_LOCAL_FIXTURES:"1"}],
  "seo-db": ["Disposable SEO / sitemap", ["backend/tests/seo-sitemap-policy.test.ts"], {CONTENTFLOW_TEST_LOCAL_FIXTURES:"1"}],
  "seo": ["SEO / Schema policy", ["backend/tests/seo-analysis.test.ts","tests/seo.test.ts","tests/seo-analysis.test.ts","tests/automatic-schema.test.ts","tests/seo-coverage.test.ts","tests/seo-title-policy.test.ts","tests/seo-indexability-policy.test.ts"]],
  "api": ["API routing and validation", ["backend/tests/security-coverage.test.ts","tests/admin-api-routing.test.ts","tests/local-admin-api-origin.test.ts","tests/public-api-origin.test.ts"]],
  "rate-limits": ["Rate limit and credential readiness", ["backend/tests/auth-rate-limits.test.ts"]],
  "cors": ["CORS, CSRF and request protection", ["backend/tests/security.test.ts","backend/tests/request-form-hardening.test.ts"]],
  "xss": ["XSS / CSP / Malicious file checks", ["backend/tests/security.test.ts","backend/tests/request-form-hardening.test.ts","backend/tests/upload-hardening.test.ts","tests/admin-content-security-policy.test.ts"]],
  "performance-unit": ["Performance and concurrency safeguards", ["backend/tests/performance.test.ts","tests/web-vitals.test.ts"]],
  "scalability-db": ["Isolated HTTP load and disposable PostgreSQL", ["backend/tests/scalability.test.ts"], {CONTENTFLOW_TEST_LOCAL_FIXTURES:"1"}],
  "vitals-redis": ["Isolated shared Redis Web Vitals", ["backend/tests/vitals-redis.test.ts"], {CONTENTFLOW_TEST_REDIS_PORT:"6379"}],
  "redis-real": ["Isolated real Redis cache and limits", ["backend/tests/redis-cache-and-limiter.test.ts"], {CONTENTFLOW_TEST_REDIS_PORT:"6379"}],
  "lint": ["ESLint code quality","lint"],
  "typecheck": ["Frontend TypeScript","typecheck"],
  "backend-build": ["Fastify backend build","backend-build"],
  "frontend-build": ["Next.js frontend build","frontend-build"]
};
const args=process.argv.slice(2);
const suiteId=args[args.indexOf("--suite")+1];
const suite=suites.find(s=>s.id===suiteId);
const runId=args.includes("--run-id")?args[args.indexOf("--run-id")+1]:randomUUID();
if(!suite || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(runId)){console.error("Invalid QA suite or run ID.");process.exit(2)}
const safeEnv={};
for(const key of ["PATH","Path","SystemRoot","SYSTEMROOT","WINDIR","TEMP","TMP","HOME","USERPROFILE","APPDATA","LOCALAPPDATA","COMSPEC","PATHEXT"]) if(process.env[key]!==undefined)safeEnv[key]=process.env[key];
Object.assign(safeEnv,{CI:"true",NEXT_TELEMETRY_DISABLED:"1",NODE_OPTIONS:"--max-old-space-size=4096",NEXT_PUBLIC_API_URL:"http://127.0.0.1:9",CONTENTFLOW_API_FORWARD_URL:"http://127.0.0.1:9",NEXT_PUBLIC_SITE_URL:"http://localhost:3000",CONTENTFLOW_USE_HOSTED_DATABASE:"false",SCHEDULED_PUBLISHING_ENABLED:"false",GOMAXPROCS:"2"});
const git=(argv)=>{try{const r=spawnSync("git",argv,{cwd:root,env:safeEnv,encoding:"utf8",timeout:5000,stdio:["ignore","pipe","ignore"]});return r.status===0?r.stdout.trim().slice(0,160):null}catch{return null}};
const report={id:runId,suite:suite.id,label:suite.label,status:"running",source:"isolated",createdAt:new Date().toISOString(),finishedAt:null,durationMs:null,commit:git(["rev-parse","HEAD"]),branch:git(["branch","--show-current"]),dirty:!!git(["status","--porcelain"]),runnerPid:process.pid,steps:suite.steps.map(id=>({id,label:steps[id][0],status:"pending",durationMs:null,exitCode:null,counts:null,results:[],log:"",message:null}))};
const runs=path.join(base,"runs");
for(const dir of [path.dirname(base),base,runs]){
 if(!fs.existsSync(dir))fs.mkdirSync(dir);
 if(fs.lstatSync(dir).isSymbolicLink()||!fs.lstatSync(dir).isDirectory())throw Error("Unsafe QA directory");
}
const lock=path.join(base,"runner.lock");
let fd;
try { fd=fs.openSync(lock,"wx",0o600);fs.writeFileSync(fd,String(process.pid));fs.closeSync(fd); }
catch { console.error("An isolated QA run is already active or its lock needs manual review.");process.exit(2); }
process.on("exit",()=>{try{if(fs.readFileSync(lock,"utf8")===String(process.pid))fs.unlinkSync(lock)}catch{}});
const reportPath=path.join(runs,runId+".json");
function save(){const tmp=reportPath+".tmp-"+process.pid;fs.writeFileSync(tmp,JSON.stringify(report,null,2),{encoding:"utf8",mode:0o600});fs.renameSync(tmp,reportPath)}
if(fs.existsSync(reportPath)){console.error("Run already exists.");process.exit(2)}
save();

function sanitize(input){
 return input.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,"")
 .replace(/(?:postgres(?:ql)?|rediss?|https?):\/\/[^\s"'<>]*:[^\s"'<>]*@[^\s"'<>]+/gi,"[redacted connection]")
 .replace(/((?:token|secret|password|authorization|api[_ -]?key)\s*[:=]\s*)(?:Bearer\s+)?[^\s,;"}]+/gi,"$1[redacted]")
 .replace(/\b(?:gh[pousr]_[a-zA-Z0-9]{10,}|github_pat_[a-zA-Z0-9_]{20,}|eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g,"[redacted]")
 .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,"");
}
const MAX_LOG=160_000;
function summarize(text) {
 const lines=text.split(/\r?\n/);
 const counts={};
 for(const line of lines){const m=line.match(/^\s*(?:\u2139\s*)?(tests|pass|fail|skipped|cancelled)\s+(\d+)\s*$/i);if(m)counts[m[1].toLowerCase()]=Number(m[2]);}
 const results=lines.flatMap(line=>{const m=line.match(/^\s*([\u2714\u2716\uFE63\u2212\u002D])\s+(.{1,350})$/u);return m?[{status:m[1]==="\u2714"?"passed":m[1]==="\u2716"?"failed":"skipped",name:m[2].trim()}]:[]}).slice(0,600);
 return {counts:typeof counts.tests==="number"?{total:counts.tests,passed:counts.pass??0,failed:counts.fail??0,skipped:counts.skipped??0,cancelled:counts.cancelled??0}:null,results};
}
let snapshot;
function isolatedSnapshot(){
 if(snapshot)return snapshot;
 const work=path.join(base,"work");
 if(!fs.existsSync(work))fs.mkdirSync(work);
 if(fs.lstatSync(work).isSymbolicLink()||!fs.lstatSync(work).isDirectory())throw Error("Unsafe workspace");
 snapshot=path.join(work,runId);
 if(fs.existsSync(snapshot))throw Error("QA snapshot already exists");
 fs.mkdirSync(snapshot);
 const items=["app","components","lib","public","backend/src","backend/tsconfig.json","backend/package.json","backend/tests","scripts","tests","package.json","package-lock.json","tsconfig.json","next.config.ts","next-env.d.ts","middleware.ts","eslint.config.mjs"];
 for(const name of items){
   const source=path.join(root,name),target=path.join(snapshot,name);
   if(!fs.existsSync(source))continue;
   fs.mkdirSync(path.dirname(target),{recursive:true});
   fs.cpSync(source,target,{recursive:true,filter:from=>{
     const p=path.relative(root,from).split(/[\\/]/).join("/");
     if(p.startsWith("public/uploads/forms/")||p==="public/uploads/forms"||p.split("/").some(n=>n.startsWith(".env")||["node_modules",".git",".next",".contentflow-verification","dist","backups"].includes(n)))return false;
     return !fs.lstatSync(from).isSymbolicLink();
   }});
 }
 for(const name of ["node_modules","backend/node_modules"]){
   const source=path.join(root,name),target=path.join(snapshot,name);
   if(!fs.existsSync(source))throw Error("Dependencies not installed");
   fs.symlinkSync(source,target,process.platform==="win32"?"junction":"dir");
 }
 return snapshot;
}
function cleanSnapshot(){
 if(!snapshot)return;
 const expected=path.join(base,"work",runId);
 if(snapshot!==expected||path.dirname(snapshot)!==path.join(base,"work")||!fs.existsSync(snapshot))return;
 for(const name of ["node_modules","backend/node_modules"]){
 const link=path.join(snapshot,name);if(!fs.existsSync(link))continue;
 if(!fs.lstatSync(link).isSymbolicLink())throw Error("Unexpected workspace dependency directory");
 if(process.platform==="win32")fs.rmdirSync(link);else fs.unlinkSync(link);
 }
 // This UUID workspace was exclusively created by this run and contains only a disposable source copy.
 if(!fs.lstatSync(snapshot).isSymbolicLink()&&fs.realpathSync(snapshot)===path.join(fs.realpathSync(path.dirname(snapshot)),runId))fs.rmSync(snapshot,{recursive:true,force:true});
}
function command(id){
 const spec=steps[id],kind=spec[1];
 if(Array.isArray(kind)){
   if(spec[2] && !spec[2].CONTENTFLOW_TEST_REDIS_PORT){
     // Opt-in fixture runners read only a validated loopback DATABASE_URL and create uniquely named disposable databases.
     const envFile=path.join(root,"backend/.env");
     if(!fs.existsSync(envFile))return {skip:"Disposable local PostgreSQL fixture is not configured."};
   }
   return {argv:[path.join(root,"scripts/security-regression.mjs"),...kind],cwd:root,env:{...safeEnv,...spec[2]},timeout:720_000,test:true};
 }
 if(kind==="secrets")return {argv:["--test",path.join(root,"tests/secret-files.test.mjs")],cwd:root,env:safeEnv,timeout:60_000,test:true};
 const dir=isolatedSnapshot(), env={...safeEnv,NODE_ENV:"production"};
 if(kind==="lint"){
    const bin=path.join(root,"node_modules/eslint/bin/eslint.js");
    if(!fs.existsSync(bin)||!fs.existsSync(path.join(dir,"eslint.config.mjs")))return {skip:"ESLint is not installed/configured."};
    return {argv:[bin,"app","components","lib","backend/src","backend/tests","tests","scripts"],cwd:dir,env,timeout:480_000};
 }
 if(kind==="backend-build")return {argv:[path.join(root,"backend/node_modules/typescript/bin/tsc"),"--project",path.join(dir,"backend/tsconfig.json")],cwd:dir,env,timeout:480_000};
 if(kind==="typecheck")return {argv:[path.join(root,"node_modules/typescript/bin/tsc"),"--noEmit","--project",path.join(dir,"tsconfig.json")],cwd:dir,env,timeout:480_000};
 return {argv:[path.join(root,"node_modules/next/dist/bin/next"),"build"],cwd:dir,env,timeout:900_000};
}
async function execute(step,cmd){
 return new Promise((resolve)=>{
  let log="",captured="",settled=false,timedOut=false;
  const child=spawn(process.execPath,cmd.argv,{cwd:cmd.cwd,env:cmd.env,windowsHide:true,stdio:["ignore","pipe","pipe"]});
  function append(data){const clean=sanitize(data.toString());log=(log+clean).slice(-MAX_LOG);captured=(captured+clean).slice(-500_000);step.log=log}
  const stdout=new StringDecoder("utf8"),stderr=new StringDecoder("utf8");
  child.stdout.on("data",data=>append(stdout.write(data)));child.stderr.on("data",data=>append(stderr.write(data)));
  child.stdout.once("end",()=>append(stdout.end()));child.stderr.once("end",()=>append(stderr.end()));
  const interval=setInterval(()=>{try{save()}catch{}},3000);
  const timeout=setTimeout(()=>{timedOut=true;child.kill()},cmd.timeout);
  function done(code,reason){if(settled)return;settled=true;clearInterval(interval);clearTimeout(timeout);step.log=log||reason||"";if(cmd.test)Object.assign(step,summarize(captured));step.exitCode=typeof code==="number"?code:null;step.status=code===0&&!timedOut&&(!cmd.test||!!step.counts&&step.counts.failed===0&&step.counts.cancelled===0&&step.counts.passed>0)?"passed":"failed";step.message=timedOut?"The isolated check exceeded its time budget.":reason||null;resolve();}
  child.once("error",()=>done(null,"The check process could not start."));
  child.once("close",(code)=>done(code,null));
 });
}
(async()=>{
 try{
  for(const step of report.steps){
   step.status="running";const start=Date.now();save();
   try{
    const cmd=command(step.id);
    if(cmd.skip){step.status="skipped";step.message=cmd.skip}else await execute(step,cmd);
   }catch{step.status="failed";step.message="Could not prepare the isolated check."}
   if(step.status==="passed"&&step.id!=="synthetic-all"&&step.counts?.skipped&&["auth-db","posts-db","revisions-db","media-db","newsletter-db","optimizer-db","seo-db","redis-real","scalability-db","vitals-redis"].includes(step.id)&&step.counts.passed===0){step.status="incomplete";step.message="Required fixture checks did not execute."}
   step.durationMs=Date.now()-start;save();
   console.log("[QA] "+step.label+" "+step.status+" "+(step.counts?JSON.stringify(step.counts):""));
  }
  report.status=report.steps.some(s=>s.status==="failed")?"failed":report.steps.some(s=>s.status==="skipped"||s.status==="incomplete"||s.status==="pending")?"incomplete":"passed";
 }catch{report.status="failed"}
 finally{
  try{cleanSnapshot()}catch{console.warn("[QA] Isolated build workspace retained for manual cleanup.")}
  report.finishedAt=new Date().toISOString();report.durationMs=Date.now()-Date.parse(report.createdAt);save();
  console.log("CF_QA_REPORT "+JSON.stringify({id:report.id,suite:report.suite,status:report.status,commit:report.commit,steps:report.steps.map(({id,status,counts,durationMs,message})=>({id,status,counts,durationMs,message}))}));
  process.exitCode=report.status==="passed"?0:1;
 }
})();
