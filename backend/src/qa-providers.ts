/** Read-only provider integration; all credentials stay on the backend. */
type Json = Record<string, unknown>;
const githubRepo=()=>process.env.CONTENTFLOW_QA_GITHUB_REPO?.trim() ?? "";
const githubToken=()=>process.env.CONTENTFLOW_QA_GITHUB_TOKEN?.trim() ?? "";
const record=(value:unknown):Json=>value&&typeof value==="object"&&!Array.isArray(value)?value as Json:{};
const rows=(value:unknown):Json[]=>Array.isArray(value)?value.map(record):[];
const str=(value:unknown,max=300)=>typeof value==="string"?value.slice(0,max):"";
const knownRepo=/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const runId=/^[1-9][0-9]{0,18}$/;
function githubConfigured(){return knownRepo.test(githubRepo())&&githubToken().length>0}
export function providerConfiguration(){return {
 github:{configured:githubConfigured(),repository:knownRepo.test(githubRepo())?githubRepo():null,dispatchEnabled:githubConfigured()&&process.env.CONTENTFLOW_QA_GITHUB_DISPATCH==="true"},
}}
export function sanitizeQaLog(value:string):string{
 for(const secret of [githubToken()])if(secret.length>=8)value=value.split(secret).join("[redacted]");
 return value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,"")
   .replace(/(?:postgres(?:ql)?|rediss?|https?):\/\/[^\s"'<>]*:[^\s"'<>]*@[^\s"'<>]+/gi,"[redacted connection]")
   .replace(/((?:token|secret|password|authorization|api[_ -]?key)\s*[:=]\s*)(?:Bearer\s+)?[^\s,;"}]+/gi,"$1[redacted]")
   .replace(/\b(?:gh[pousr]_[a-zA-Z0-9]{10,}|github_pat_[a-zA-Z0-9_]{20,}|eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g,"[redacted]")
   .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,"").slice(-160_000);
}
class ProviderError extends Error {constructor(readonly provider:string,readonly status:number){super(provider+" returned HTTP "+status)}}
async function request(url:URL,token:string,provider:string,init:RequestInit={}):Promise<Response>{
 return fetch(url,{...init,redirect:"manual",headers:{Accept:"application/json",Authorization:"Bearer "+token,...(init.body?{"Content-Type":"application/json"}:{})},signal:AbortSignal.timeout(8000)}).catch(()=>{throw new ProviderError(provider,503)});
}
async function github(path:string,init:RequestInit={}){
 if(!githubConfigured())throw new ProviderError("GitHub",503);
 const url=new URL("https://api.github.com/repos/"+githubRepo()+path);
 const res=await request(url,githubToken(),"GitHub",init);
 if(!res.ok)throw new ProviderError("GitHub",res.status);
 return res.status===204?{}:await res.json() as unknown;
}
function githubLink(value:unknown):string|null{try{const u=new URL(str(value));return u.protocol==="https:"&&u.hostname==="github.com"&&u.pathname.startsWith("/"+githubRepo()+"/")?u.href:null}catch{return null}}
export async function githubRuns(){
 const data=record(await github("/actions/workflows/ci.yml/runs?per_page=30"));
 return rows(data.workflow_runs).filter(r=>typeof r.id==="number").map(r=>({id:String(r.id),name:str(r.name),status:str(r.status),conclusion:str(r.conclusion),event:str(r.event),branch:str(r.head_branch),commit:str(r.head_sha,64),createdAt:str(r.created_at),updatedAt:str(r.updated_at),url:githubLink(r.html_url)}));
}
async function verifyRun(id:string){
 if(!runId.test(id))throw new ProviderError("GitHub",400);
 const r=record(await github("/actions/runs/"+id));
 if(!str(r.path).startsWith(".github/workflows/ci.yml")||String(r.id)!==id)throw new ProviderError("GitHub",404);
 return r;
}
export async function githubJobs(id:string){
 await verifyRun(id);
 const data=record(await github("/actions/runs/"+id+"/jobs?per_page=50"));
 return rows(data.jobs).filter(j=>typeof j.id==="number").map(j=>({id:String(j.id),name:str(j.name),status:str(j.status),conclusion:str(j.conclusion),startedAt:str(j.started_at),completedAt:str(j.completed_at),url:githubLink(j.html_url),steps:rows(j.steps).map(s=>({name:str(s.name),status:str(s.status),conclusion:str(s.conclusion),number:s.number,startedAt:str(s.started_at),completedAt:str(s.completed_at)}))}));
}
async function boundedText(res:Response){
 if(!res.body)return "";
 const reader=res.body.getReader(), decoder=new TextDecoder();let combined="",bytes=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>600_000){await reader.cancel();break}combined+=decoder.decode(value,{stream:true})}}finally{reader.releaseLock()}
 return sanitizeQaLog(combined);
}
export async function githubJobLog(id:string,job:string){
 if(!runId.test(job))throw new ProviderError("GitHub",400);
 if(!(await githubJobs(id)).some(row=>row.id===job))throw new ProviderError("GitHub",404);
 const res=await request(new URL("https://api.github.com/repos/"+githubRepo()+"/actions/jobs/"+job+"/logs"),githubToken(),"GitHub");
 if(res.status===302||res.status===307){
  const redirect=res.headers.get("location");if(!redirect)throw new ProviderError("GitHub",502);
  const u=new URL(redirect);if(u.protocol!=="https:"||u.username||u.password||![".actions.githubusercontent.com",".blob.core.windows.net"].some(s=>u.hostname.endsWith(s)))throw new ProviderError("GitHub",502);
  // Never forward the GitHub token to the signed log-download host.
  const output=await fetch(u,{redirect:"error",signal:AbortSignal.timeout(8000)});
  if(!output.ok)throw new ProviderError("GitHub",output.status);
  return await boundedText(output);
 }
 if(!res.ok)throw new ProviderError("GitHub",res.status);
 return await boundedText(res);
}
export async function dispatchGithub(suite:string,allowed:string[]){
 if(!providerConfiguration().github.dispatchEnabled)throw new ProviderError("GitHub dispatch",503);
 if(!allowed.includes(suite))throw new ProviderError("GitHub",400);
 const ref=process.env.CONTENTFLOW_QA_GITHUB_REF?.trim()||"main";
 if(!/^[A-Za-z0-9._/-]{1,100}$/.test(ref))throw new ProviderError("GitHub",400);
 // The dashboard may dispatch verification only, never a production release.
 await github("/actions/workflows/ci.yml/dispatches",{method:"POST",body:JSON.stringify({ref,inputs:{suite}})});
 return {accepted:true};
}
export function safeProviderError(error:unknown){return error instanceof ProviderError?error.message:"Provider request failed or timed out."}
