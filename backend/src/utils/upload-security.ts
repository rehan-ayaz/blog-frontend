import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import sharp from "sharp";
import { parseDocument, DomUtils } from "htmlparser2";

export const uploadMaxBytes = 10 * 1024 * 1024;
export const uploadMaxPixels = 20_000_000;
export const uploadMaxDimension = 8192;
export const uploadOwnerQuota = 250 * 1024 * 1024;
export const uploadPendingQuota = 30 * 1024 * 1024;
const fileTypes: Record<string, string[]> = {
  "image/png": ["png"], "image/jpeg": ["jpg","jpeg"], "image/webp": ["webp"], "image/gif": ["gif"], "image/avif": ["avif"], "image/x-icon": ["ico"],
  "video/mp4": ["mp4"], "video/webm": ["webm"], "audio/mpeg": ["mp3"], "audio/mp4": ["m4a"], "audio/wav": ["wav"],
  "audio/ogg": ["ogg","oga"], "audio/webm": ["webm"], "audio/flac": ["flac"], "audio/aac": ["aac"],
  "application/pdf": ["pdf"], "text/plain": ["txt"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["docx"]
};
const executable = new Set(["exe","dll","msi","com","bat","cmd","ps1","vbs","js","jse","html","htm","xhtml","php","asp","aspx","jsp","scr","lnk","jar","svg","svgz","sh","hta","docm","xlsm","pptm"]);
const exec = promisify(execFile);
let processing = 0;
export type ScanVerdict = "clean" | "rejected" | "unavailable";
export type UploadScanner = (bytes: Buffer) => Promise<ScanVerdict>;
export type VerifiedUpload = { bytes: Buffer; mime: string; filename: string; width?: number; height?: number };
export class UploadSecurityError extends Error {
  constructor(readonly status: 400 | 413 | 422 | 429 | 503, message: string) { super(message); }
  get statusCode() { return this.status; }
}
const bad = (message = "File extension, MIME type or contents are not supported.") => new UploadSecurityError(400, message);
const unavailable = () => new UploadSecurityError(503, "Security scanning is unavailable. No file has been published.");

export function canonicalMime(mime: string): string {
  const value = mime.toLowerCase();
  return value === "image/jpg" ? "image/jpeg" : value === "image/vnd.microsoft.icon" ? "image/x-icon"
    : value === "audio/x-wav" ? "audio/wav" : value;
}

export function expectedExtension(filename: string, mime: string): string | undefined {
  if (!filename || filename.length > 200 || /[\\/:\u0000-\u001f\u007f]/.test(filename) || filename.endsWith(".") || filename.endsWith(" ")) return;
  const parts = filename.toLowerCase().split(".");
  if (parts.length < 2 || !parts[0] || parts.slice(1,-1).some(part => executable.has(part))) return;
  const ext = parts.at(-1)!;
  return fileTypes[canonicalMime(mime)]?.includes(ext) ? ext : undefined;
}

const has = (b: Buffer, offset: number, ascii: string) => b.subarray(offset, offset + ascii.length).toString("ascii") === ascii;
function validSignature(b: Buffer, mime: string): boolean {
  if (b.length < 4) return mime === "text/plain" && b.length > 0;
  switch(mime) {
    case "image/png": return b.length >= 24 && b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && has(b,12,"IHDR");
    case "image/jpeg": return b[0] === 255 && b[1] === 216 && b[2] === 255;
    case "image/gif": return has(b,0,"GIF87a") || has(b,0,"GIF89a");
    case "image/webp": return has(b,0,"RIFF") && has(b,8,"WEBP");
    case "image/avif": return has(b,4,"ftyp") && /(?:avif|avis)/.test(b.subarray(8,64).toString("ascii"));
    case "image/x-icon": return b.readUInt16LE(0) === 0 && b.readUInt16LE(2) === 1;
    case "video/mp4": case "audio/mp4": return b.length >= 16 && has(b,4,"ftyp");
    case "video/webm": case "audio/webm": return b.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])) && b.subarray(0,512).includes(Buffer.from("webm"));
    case "audio/mpeg": return has(b,0,"ID3") || (b[0] === 255 && (b[1]! & 0xe0) === 0xe0 && (b[1]! & 6) !== 0);
    case "audio/wav": return has(b,0,"RIFF") && has(b,8,"WAVE");
    case "audio/ogg": return has(b,0,"OggS") && b[4] === 0;
    case "audio/flac": return has(b,0,"fLaC");
    case "audio/aac": return b[0] === 255 && (b[1]! & 0xf6) === 0xf0;
    case "application/pdf": {
      // Never execute PDF components in the application; serve scanned files as downloads.
      return /^%PDF-[12]\.\d/.test(b.subarray(0,8).toString("ascii")) &&
        /%%EOF[\s\x00]*$/.test(b.subarray(-2048).toString("latin1")) &&
        !/\/(?:JavaScript|JS|Launch|EmbeddedFile|OpenAction|RichMedia|AA)\b/i.test(b.toString("latin1"));
    }
    case "text/plain":
      try { return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(new TextDecoder("utf-8", {fatal:true}).decode(b)); } catch { return false; }
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document": return safeDocx(b);
    default: return false;
  }
}

// Inspect ZIP central directory without extracting or inflating any user-controlled entry.
function safeDocx(b: Buffer): boolean {
  if (b.length < 22 || b.readUInt32LE(0) !== 0x04034b50) return false;
  let e = -1;
  for (let i=b.length-22;i>=Math.max(0,b.length-65557);i--) {
    if (b.readUInt32LE(i)===0x06054b50 && i+22+b.readUInt16LE(i+20)===b.length) { e=i; break; }
  }
  if (e < 0 || b.readUInt16LE(e+4) || b.readUInt16LE(e+6)) return false;
  const count=b.readUInt16LE(e+10), size=b.readUInt32LE(e+12), start=b.readUInt32LE(e+16);
  if (!count||count>250||b.readUInt16LE(e+8)!==count||start+size!==e) return false;
  let offset=start,total=0;
  const names=new Set<string>();
  for(let i=0;i<count;i++) {
    if(offset+46>e||b.readUInt32LE(offset)!==0x02014b50) return false;
    const flags=b.readUInt16LE(offset+8), method=b.readUInt16LE(offset+10), compressed=b.readUInt32LE(offset+20), plain=b.readUInt32LE(offset+24);
    const n=b.readUInt16LE(offset+28),extra=b.readUInt16LE(offset+30),comment=b.readUInt16LE(offset+32),local=b.readUInt32LE(offset+42);
    if((flags&1)||![0,8].includes(method)||!n||n>512||offset+46+n+extra+comment>e||local+30>start||b.readUInt32LE(local)!==0x04034b50) return false;
    const name=b.subarray(offset+46,offset+46+n).toString("utf8");
    if(name.startsWith("/")||name.includes("\\")||name.includes("\0")||name.split("/").includes("..")||names.has(name)|| /(?:vbaProject|activex|embeddings|oleObject|\.exe$|\.dll$|\.js$)/i.test(name)) return false;
    names.add(name);
    const dataStart=local+30+b.readUInt16LE(local+26)+b.readUInt16LE(local+28);
    if(dataStart+compressed>start||plain>10*1024*1024) return false;
    total+=plain;if(total>35*1024*1024)return false;
    offset+=46+n+extra+comment;
  }
  return offset===e && names.has("[Content_Types].xml") && names.has("word/document.xml");
}

function embeddedIconPng(b: Buffer): Buffer {
  if (b.length<22) throw bad("Choose a valid PNG or PNG-based ICO favicon.");
  const count=b.readUInt16LE(4);
  if (!count || count>16 || 6+16*count>b.length) throw bad("Invalid icon directory.");
  let largest: Buffer | undefined, area=0;
  for(let i=0;i<count;i++) {
    const j=6+16*i, size=b.readUInt32LE(j+8), offset=b.readUInt32LE(j+12);
    if (!size || offset<6+16*count || offset+size>b.length) throw bad("Invalid icon contents.");
    const entry=b.subarray(offset,offset+size);
    const a=(b[j]||256)*(b[j+1]||256);
    if (validSignature(entry,"image/png") && a>area) {largest=entry;area=a;}
  }
  if(!largest)throw bad("Use a PNG favicon or an ICO containing a PNG image.");
  return largest;
}
async function defenderScan(bytes: Buffer): Promise<ScanVerdict> {
  let dir: string | undefined;
  try {
    const platform = path.join(process.env.ProgramData || "C:\\ProgramData", "Microsoft", "Windows Defender", "Platform");
    let exe = path.join(process.env.ProgramFiles || "C:\\Program Files", "Windows Defender", "MpCmdRun.exe");
    const versions = await fs.readdir(platform).catch(() => []);
    for (const version of versions.filter(x => /^\d+(?:\.\d+)+-?\d*$/.test(x)).sort().reverse()) {
      const candidate=path.join(platform,version,"MpCmdRun.exe");
      if(await fs.stat(candidate).then(s=>s.isFile()).catch(()=>false)){exe=candidate;break;}
    }
    if (!(await fs.stat(exe).then(s=>s.isFile()).catch(()=>false))) return "unavailable";
    dir = await fs.mkdtemp(path.join(os.tmpdir(),"cf-scan-"));
    const entry = path.join(dir,"upload.bin");
    await fs.writeFile(entry,bytes,{flag:"wx",mode:0o600});
    await exec(exe,["-Scan","-ScanType","3","-File",entry,"-DisableRemediation","-CpuThrottling","30"],{timeout:15_000,maxBuffer:64*1024,windowsHide:true});
    const current = await fs.readFile(entry);
    if (!current.equals(bytes)) return "rejected";
    return "clean";
  } catch (error) {
    // Defender exit 2 covers both detections and scanning failures; never publish.
    return error && typeof error === "object" && "code" in error && error.code === 2 ? "rejected" : "unavailable";
  } finally {
    if(dir){await fs.unlink(path.join(dir,"upload.bin")).catch(()=>{});await fs.rmdir(dir).catch(()=>{});}
  }
}

async function clamdScan(bytes: Buffer, port: number): Promise<ScanVerdict> {
  if (!Number.isInteger(port) || port<1 || port>65535) return "unavailable";
  return new Promise(resolve=>{
    const socket=net.createConnection({host:"127.0.0.1",port});
    let response="",settled=false;
    const finish=(verdict:ScanVerdict)=>{if(settled)return;settled=true;clearTimeout(timer);socket.destroy();resolve(verdict);};
    const timer=setTimeout(()=>finish("unavailable"),12_000);
    socket.on("error",()=>finish("unavailable"));
    socket.on("data",chunk=>{
      response+=chunk.toString("utf8");if(response.length>2048)return finish("unavailable");
      if(response.includes("\0")||response.includes("\n")){
        const normalized=response.replace(/[\0\r\n]+$/,"");
        finish(normalized==="stream: OK"?"clean":/ FOUND$/.test(normalized)?"rejected":"unavailable");
      }
    });
    socket.on("end",()=>finish("unavailable"));
    socket.on("connect",()=>{
      socket.write("zINSTREAM\0");
      const size=Buffer.alloc(4);
      size.writeUInt32BE(bytes.length);
      socket.write(size); socket.write(bytes); socket.write(Buffer.alloc(4));
    });
  });
}

async function approvedRemoteScan(bytes: Buffer, configured: string, token: string): Promise<ScanVerdict> {
  try {
    const url = new URL(configured);
    if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash||!token)return "unavailable";
    const digest=createHash("sha256").update(bytes).digest("hex");
    const response=await fetch(url,{method:"POST",redirect:"error",signal:AbortSignal.timeout(12_000),
      headers:{"Authorization":"Bearer "+token,"Content-Type":"application/octet-stream","X-Content-SHA256":digest},body:new Uint8Array(bytes)});
    if(!response.ok||!response.body)return "unavailable";
    const reader=response.body.getReader();let text="",total=0;
    try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>2048){await reader.cancel();return "unavailable";}text+=new TextDecoder().decode(value);}}finally{reader.releaseLock();}
    const result=JSON.parse(text) as {verdict?:unknown;sha256?:unknown};
    if(result.sha256!==digest)return "unavailable";
    return result.verdict==="clean"?"clean":result.verdict==="infected"?"rejected":"unavailable";
  }catch{return "unavailable";}
}

/** No default production scanner or third-party disclosure: use an explicitly configured, trusted service. */
export const scanUpload: UploadScanner = async bytes=>{
  const url=process.env.CONTENTFLOW_UPLOAD_SCAN_URL;
  if(url) return approvedRemoteScan(bytes,url,process.env.CONTENTFLOW_UPLOAD_SCAN_TOKEN||"");
  if(process.env.CONTENTFLOW_CLAMD_PORT) return clamdScan(bytes,Number(process.env.CONTENTFLOW_CLAMD_PORT));
  if(process.env.NODE_ENV==="development" && process.platform==="win32")return defenderScan(bytes);
  return "unavailable";
};

async function requireClean(bytes: Buffer, scanner: UploadScanner) {
  const verdict=await scanner(bytes).catch(()=> "unavailable");
  if(verdict==="rejected")throw new UploadSecurityError(422,"File rejected by security inspection.");
  if(verdict!=="clean")throw unavailable();
}

/** Strict static SVG compatibility for historical stored logos only.
 * New SVG uploads remain disabled. Reject unsupported constructs rather than
 * allowing browser XML/parser ambiguities. Serialize only a validated tree.
 */
export function sanitizeLegacySvg(bytes: Buffer): Buffer {
  if (!bytes.length || bytes.length > 256*1024) throw bad("Historical SVG exceeds the safe size limit.");
  let source: string;
  try { source = new TextDecoder("utf-8",{fatal:true}).decode(bytes); } catch { throw bad("Invalid SVG encoding."); }
  source=source.replace(/^\uFEFF?\s*<\?xml\s+version\s*=\s*["']1\.[01]["'](?:\s+encoding\s*=\s*["']UTF-8["'])?(?:\s+standalone\s*=\s*["'](?:yes|no)["'])?\s*\?>/i,"");
  // The BOM is optional. Strip a normal leading XML declaration as well.
  source=source.replace(/^\s*<\?xml\s+version\s*=\s*["']1\.[01]["'](?:\s+encoding\s*=\s*["']UTF-8["'])?(?:\s+standalone\s*=\s*["'](?:yes|no)["'])?\s*\?>/i,"");
  if(/<\?|<!DOCTYPE|<!ENTITY|<!\[CDATA/i.test(source))throw bad("Active SVG declarations are not permitted.");
  const doc=parseDocument(source,{xmlMode:true,decodeEntities:true});
  const roots=doc.children.filter(n=>n.type==="tag");
  if(roots.length!==1||!roots[0]||!("name" in roots[0])||roots[0].name!=="svg"||doc.children.some(n=>n.type!=="tag"&&n.type!=="comment"&&!(n.type==="text"&&!n.data.trim())))throw bad("Invalid SVG document.");
  const tags=new Set(["svg","g","path","rect","circle","ellipse","line","polyline","polygon","title","desc","defs","clipPath","linearGradient","radialGradient","stop","mask"]);
  const attrs=new Set(["xmlns","viewBox","width","height","x","y","x1","x2","y1","y2","cx","cy","r","rx","ry","fx","fy","d","points","fill","fill-rule","fill-opacity","stroke","stroke-opacity","stroke-width","stroke-linecap","stroke-linejoin","stroke-miterlimit","stroke-dasharray","stroke-dashoffset","opacity","transform","gradientTransform","gradientUnits","offset","stop-color","stop-opacity","clip-path","clip-rule","mask","maskUnits","maskContentUnits","preserveAspectRatio","id","role","aria-labelledby","aria-label"]);
  let count=0,complexity=0;
  function inspect(node: (typeof doc.children)[number], depth: number) {
    if(++count>2000||depth>40) throw bad("Historical SVG is too complex.");
    if(node.type==="comment")return;
    if(node.type==="text"){if(node.data.length>5000)throw bad("Historical SVG text is too long.");return;}
    if(node.type!=="tag"||!tags.has(node.name))throw bad("Unsupported or active historical SVG content.");
    for(const [key,value] of Object.entries(node.attribs)){
      if(!attrs.has(key)||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)||value.length>100_000)throw bad("Unsupported or active historical SVG attribute.");
      complexity+=value.length;if(complexity>200_000)throw bad("Historical SVG is too complex.");
      if(key==="xmlns"&&value!=="http://www.w3.org/2000/svg")throw bad("Invalid SVG namespace.");
      if(/(?:javascript:|data:|https?:|\\|@import)/i.test(value)&&key!=="xmlns")throw bad("External SVG references are not permitted.");
      if(/url\s*\(/i.test(value)&&!/^url\(#[A-Za-z_][A-Za-z0-9_.:-]{0,100}\)$/.test(value))throw bad("External SVG references are not permitted.");
      if((key==="width"||key==="height")&&node.name==="svg"&&/^[\d.]+(?:px)?$/.test(value)&&Number.parseFloat(value)>uploadMaxDimension)throw bad("Historical SVG dimensions exceed the limit.");
    }
    for(const child of node.children)inspect(child,depth+1);
  }
  inspect(roots[0]!,0);
  return Buffer.from(DomUtils.getOuterHTML(roots[0]!,{xmlMode:true}),"utf8");
}

/** The only path from an untrusted file to a publishable file. */
export async function verifyUpload(filename: string, claimedMime: string, bytes: Buffer, scanner: UploadScanner = scanUpload): Promise<VerifiedUpload> {
  if (!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>uploadMaxBytes) throw new UploadSecurityError(413,"Choose a file up to 10 MB.");
  let mime=canonicalMime(claimedMime);
  const ext=expectedExtension(filename,mime);
  if(!ext||!validSignature(bytes,mime))throw bad();
  if(processing>=2)throw new UploadSecurityError(429,"Upload inspection is busy. Try again shortly.");
  processing++;
  try{
    await requireClean(bytes,scanner);
    if(!mime.startsWith("image/"))return {bytes,mime,filename};
    const ico=mime==="image/x-icon";
    const input=ico?embeddedIconPng(bytes):bytes;
    if(ico)mime="image/png";
    const image=sharp(input,{animated:true,limitInputPixels:uploadMaxPixels,failOn:"warning",sequentialRead:true});
    const meta=await image.metadata();
    const expected:Record<string,string>={"image/png":"png","image/jpeg":"jpeg","image/webp":"webp","image/gif":"gif","image/avif":"heif"};
    const w=meta.width||0,h=meta.pageHeight||meta.height||0,pages=meta.pages||1;
    if(!w||!h||w>uploadMaxDimension||h>uploadMaxDimension||pages>60||w*h*pages>uploadMaxPixels||
        meta.format!==expected[mime])throw bad("Image could not be safely decoded or exceeds dimension limits.");
    let transform=image.timeout({seconds:8});
    if(pages===1)transform=transform.rotate();
    switch(mime){case "image/png":transform=transform.png();break;case "image/jpeg":transform=transform.jpeg({quality:90});break;case "image/webp":transform=transform.webp({quality:90});break;case "image/gif":transform=transform.gif();break;case "image/avif":transform=transform.avif({quality:80});break;default:throw bad();}
    const out=await transform.toBuffer({resolveWithObject:true});
    if(!out.data.length||out.data.length>uploadMaxBytes)throw new UploadSecurityError(413,"Processed image is too large.");
    await requireClean(out.data,scanner);
    return {bytes:out.data,mime,filename:ico?filename.replace(/\.ico$/i,".png"):filename,width:out.info.width,height:out.info.pageHeight??out.info.height};
  } catch(error) {
    if(error instanceof UploadSecurityError)throw error;
    throw bad("Image is malformed or could not be safely processed.");
  } finally {processing--;}
}
