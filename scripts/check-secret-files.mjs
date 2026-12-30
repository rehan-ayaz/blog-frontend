import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const providerPattern = "(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{70,}|vercel_blob_rw_[A-Za-z0-9_-]{35,}|AKIA[A-Z0-9]{16})";
const sensitiveKey = /(?:SECRET|TOKEN|PASSWORD|PASSWD|ENCRYPTION_KEY|PRIVATE_KEY|API_KEY|SESSION_EPOCH|DATABASE_URL|REDIS_URL|DATABASE_SSL_CA)/i;

export function forbiddenSecretPath(file) {
  const name=basename(file.replaceAll("\\","/")).toLowerCase();
  return (/^\.env/.test(name) && name!==".env.example") ||
    /(?:^|\/)\.vercel(?:\/|$)/i.test(file.replaceAll("\\","/")) ||
    [".npmrc",".netrc"].includes(name) ||
    /\.(pem|key|p12|pfx|dump)$/.test(name) ||
    /^(credentials|service-account).*\.json$/.test(name);
}

export function sampleIssues(content) {
  const issues=[];
  for (const [,key,raw] of content.matchAll(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=([^\r\n]*)/gm)) {
    const value=raw.trim().replace(/^["']|["']$/g,"");
    if (key.startsWith("NEXT_PUBLIC_") && sensitiveKey.test(key)) { issues.push(key+" is a public secret name");continue; }
    if (!value) continue;
    if (["DATABASE_URL","REDIS_URL"].includes(key)) {
      try {
        const url=new URL(value);
        const local=["localhost","127.0.0.1","[::1]"].includes(url.hostname);
        const placeholder=/^(?:|postgres|password|example|user|username|change.?me|replace.?me)$/i;
        if (local && placeholder.test(decodeURIComponent(url.username)) && placeholder.test(decodeURIComponent(url.password))) continue;
      } catch { /* fail below */ }
      issues.push(key+" must be a loopback placeholder");continue;
    }
    if (sensitiveKey.test(key) && !/^(?:replace|change.?me|your[_ -]|example|generate|<)/i.test(value)) issues.push(key+" must be empty or an obvious placeholder");
  }
  return issues;
}
export function hasProviderToken(content) {
  return new RegExp(providerPattern).test(content) ||
    /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----\s+[A-Za-z0-9+/=]{32,}/.test(content);
}

function git(args, {allowNoMatch=false}={}) {
  const r=spawnSync("git",args,{encoding:"utf8",windowsHide:true,maxBuffer:16*1024*1024});
  if(r.status!==0 && !(allowNoMatch && r.status===1)) throw Error("Git could not complete the secret guard check.");
  return r.stdout || "";
}
function names(output){return output.split("\0").filter(Boolean)}
function guardPaths(files, readExample) {
  const problems=[];
  for(const file of new Set(files)) {
    if(forbiddenSecretPath(file)){problems.push(file+" (private file)");continue;}
    if(basename(file)===".env.example"){
      for(const issue of sampleIssues(readExample(file))) problems.push(file+" ("+issue+")");
    }
  }
  return problems;
}
function tokenScan(target, files) {
  // Git grep prints only names, never matching credential text.
  const args=["grep","-I","-l","-E",providerPattern];
  if(target==="worktree")args.splice(1,0,"--untracked","--exclude-standard");
  if(target==="index")args.splice(1,0,"--cached");
  else if(target!=="worktree")args.push(target);
  args.push("--");
  if(files?.length)args.push(...files);
  args.push(":!package-lock.json",":!backend/package-lock.json");
  return git(args,{allowNoMatch:true}).split(/\r?\n/).filter(Boolean).map(file=>file+" (possible provider credential)");
}
function scanCurrent(mode) {
  const files=names(git(mode==="--working-tree"?["ls-files","--cached","--others","--exclude-standard","-z"]:["ls-files","-z"]));
  const index=mode!=="--working-tree";
  const read=file=>index?git(["show",":"+file]):existsSync(file)?readFileSync(file,"utf8"):"";
  const issues=guardPaths(files,read);
  const staged=mode==="--staged"?names(git(["diff","--cached","--name-only","--diff-filter=ACMR","-z"])):undefined;
  if(mode!=="--staged"||staged.length)issues.push(...tokenScan(index?"index":"worktree",staged));
  return issues;
}
function scanPush(input) {
  const issues=[];
  const commits=new Set();
  for(const line of input.trim().split(/\r?\n/).filter(Boolean)){
    const [local,localSha,remote,remoteSha]=line.split(/\s+/);
    if(!local||!remote||!localSha||!remoteSha)throw Error("Invalid Git pre-push input.");
    if(/^0+$/.test(localSha))continue;
    if(!/^[0-9a-f]{40,64}$/.test(localSha)||!(/^[0-9a-f]{40,64}$/.test(remoteSha)))throw Error("Invalid Git ref.");
    const range=/^0+$/.test(remoteSha)?["rev-list",localSha,"--not","--remotes"]:["rev-list",localSha,"^"+remoteSha];
    for(const sha of git(range).split(/\r?\n/).filter(Boolean))commits.add(sha);
  }
  for(const sha of commits){
    const files=names(git(["diff-tree","--root","-m","--no-commit-id","--name-only","-r","--diff-filter=ACMR","-z",sha]));
    issues.push(...guardPaths(files,file=>git(["show",sha+":"+file])));
    if(files.length)issues.push(...tokenScan(sha,files));
  }
  return issues;
}
function main() {
  try{
    const mode=process.argv[2]||"--working-tree";
    const issues=mode==="--pre-push"?scanPush(readFileSync(0,"utf8")):scanCurrent(mode);
    if(issues.length){console.error("Secret guard blocked these paths or variable names (values withheld):\n"+[...new Set(issues)].join("\n"));process.exitCode=1;return;}
    console.log("Secret-file guard passed: no private tracked files or recognized provider-token patterns.");
  }catch{console.error("Secret-file guard could not verify the Git state; operation stopped safely.");process.exitCode=1;}
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url))main();