import type { FastifyInstance } from "fastify";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import suites from "../qa-suites.json" with { type: "json" };
import { authenticate, requireRole } from "../plugins/auth.js";
import { providerConfiguration, githubRuns, githubJobs, githubJobLog, dispatchGithub, safeProviderError, sanitizeQaLog } from "../qa-providers.js";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const suiteIds = suites.map(s => s.id);
const input = z.strictObject({ suite: z.string().refine(s => suiteIds.includes(s)) });
function localRoot(): string | null {
  if(process.env.NODE_ENV !== "development" || !process.env.CONTENTFLOW_QA_LOCAL_ROOT) return null;
  try {
    const root=fs.realpathSync(process.env.CONTENTFLOW_QA_LOCAL_ROOT);
    return fs.statSync(path.join(root,"scripts/qa-runner.mjs")).isFile()?root:null;
  } catch { return null; }
}
function runsDir(root:string,create=false):string|null {
  try {
    let current=root;
    for(const name of [".contentflow-verification","qa","runs"]){
      current=path.join(current,name);
      if(!fs.existsSync(current)){if(!create)return null;fs.mkdirSync(current);}
      const stat=fs.lstatSync(current);
      if(stat.isSymbolicLink()||!stat.isDirectory())return null;
    }
    return current;
  }catch{return null}
}
type Report={id:string;suite:string;label:string;status:string;createdAt:string;finishedAt:string|null;durationMs:number|null;commit:string|null;branch:string|null;dirty:boolean;runnerPid?:number;steps:Array<{id:string;label:string;status:string;durationMs:number|null;counts?:{total:number;passed:number;failed:number;skipped:number;cancelled:number}|null;log?:string;results?:unknown;message?:string|null;exitCode?:number|null}>};
function report(dir:string,id:string):Report|null{
 if(!uuid.test(id))return null;
 try{
   const file=path.join(dir,id+".json"), st=fs.lstatSync(file);
   if(st.isSymbolicLink()||!st.isFile()||st.size>4_000_000)return null;
   const r=JSON.parse(fs.readFileSync(file,"utf8")) as Report;
   if(r.id!==id||!suiteIds.includes(r.suite)||!Array.isArray(r.steps))return null;
   if(r.status==="running"){try{if(!Number.isInteger(r.runnerPid)||!r.runnerPid||r.runnerPid<1)throw Error();process.kill(r.runnerPid,0)}catch{r.status="interrupted"}}
   return r;
 }catch{return null}
}
function reports(dir:string|null){
 if(!dir)return [];
 try{return fs.readdirSync(dir).filter(s=>uuid.test(s.slice(0,-5))&&s.endsWith(".json")).map(s=>report(dir,s.slice(0,-5))).filter((r):r is Report=>!!r).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,100)}catch{return []}
}
function summary(r:Report){const {runnerPid,...rest}=r;return {...rest,steps:r.steps.map(({log,results,...s})=>s)}}
export async function qaRoutes(app:FastifyInstance){
 const guard={preHandler:[authenticate,requireRole(["admin"])]};
 let active:string|null=null;
 const prefix="/api/admin/qa";
 app.addHook("onSend",async(req,reply,payload)=>{if(req.url.startsWith(prefix))reply.header("Cache-Control","no-store");return payload});
 app.get(prefix+"/status",guard,async()=>({local:{enabled:!!localRoot(),running:!!active},suites:suites.map(({id,label,description})=>({id,label,description})),...providerConfiguration()}));
 app.get(prefix+"/runs",guard,async()=>{const root=localRoot();return {items:reports(root?runsDir(root):null).map(summary)}});
 app.get<{Params:{id:string}}>(prefix+"/runs/:id",guard,async(req,reply)=>{
   const root=localRoot(),dir=root?runsDir(root):null;const r=dir?report(dir,req.params.id):null;
   if(!r)return reply.code(404).send({error:"Report not found"});
   const {runnerPid,...safe}=r;return {...safe,steps:r.steps.map(s=>({...s,log:sanitizeQaLog(s.log??"")}))};
 });
 app.post(prefix+"/runs",{...guard,config:{rateLimit:{max:4,timeWindow:"1 minute"}}},async(req,reply)=>{
   const parsed=input.safeParse(req.body);if(!parsed.success)return reply.code(400).send({error:"Invalid test suite"});
   const root=localRoot();if(!root)return reply.code(503).send({error:"Isolated local runner is unavailable. Use configured GitHub Actions."});
   const dir=runsDir(root,true);if(!dir)return reply.code(503).send({error:"Report storage unavailable"});
   // An exclusive disk lock in the CLI additionally prevents concurrent runs across processes.
   if(active||reports(dir).some(r=>r.status==="running"))return reply.code(409).send({error:"An isolated test run is already in progress."});
   const id=randomUUID();active=id;
   const env:NodeJS.ProcessEnv={};
   for(const key of ["PATH","Path","SystemRoot","SYSTEMROOT","WINDIR","TEMP","TMP","HOME","USERPROFILE","APPDATA","LOCALAPPDATA","COMSPEC","PATHEXT"])if(process.env[key]!==undefined)env[key]=process.env[key];
   const child=spawn(process.execPath,[path.join(root,"scripts/qa-runner.mjs"),"--suite",parsed.data.suite,"--run-id",id],{cwd:root,windowsHide:true,stdio:"ignore",env});
   child.once("error",()=>{active=null;app.log.warn("Isolated QA process could not start.")});child.once("exit",()=>{active=null});child.unref();
   return reply.code(202).send({id});
 });
 app.get(prefix+"/github/runs",guard,async(_req,reply)=>{try{return {items:await githubRuns()}}catch(e){return reply.code(503).send({error:safeProviderError(e)})}});
 app.get<{Params:{id:string}}>(prefix+"/github/runs/:id/jobs",guard,async(req,reply)=>{try{return {items:await githubJobs(req.params.id)}}catch(e){return reply.code(503).send({error:safeProviderError(e)})}});
 app.get<{Params:{id:string;job:string}}>(prefix+"/github/runs/:id/jobs/:job/log",guard,async(req,reply)=>{try{return {log:await githubJobLog(req.params.id,req.params.job)}}catch(e){return reply.code(503).send({error:safeProviderError(e)})}});
 app.post(prefix+"/github/dispatch",{...guard,config:{rateLimit:{max:3,timeWindow:"1 minute"}}},async(req,reply)=>{const parsed=input.safeParse(req.body);if(!parsed.success)return reply.code(400).send({error:"Invalid suite"});try{return reply.code(202).send(await dispatchGithub(parsed.data.suite,suiteIds))}catch(e){return reply.code(503).send({error:safeProviderError(e)})}});
}

