import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

export type SocialImageProbe = { status: "ok" | "warning" | "unavailable"; detail: string; contentType?: string; width?: number; height?: number; localOnly?: boolean; checkedAt: string };
const MAX_BYTES = 512 * 1024;
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
function current(part: Omit<SocialImageProbe,"checkedAt">): SocialImageProbe { return { ...part, checkedAt: new Date().toISOString() }; }

export function isPublicIpv4(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const [a,b,c] = address.split(".").map(Number) as [number,number,number,number];
  return a > 0 && a < 224 && a !== 10 && a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) && !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && (b === 168 || b === 0 && (c === 0 || c === 2) || b === 88 && c === 99)) &&
    !(a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)) && !(a === 203 && b === 0 && c === 113);
}

export function imageDimensions(bytes: Buffer): { format: string; width: number; height: number } | undefined {
  if (bytes.length >= 24 && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && bytes.toString("ascii",12,16)==="IHDR")
    return {format:"png",width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)};
  if (bytes.length >= 10 && /^GIF8[79]a$/.test(bytes.toString("ascii",0,6))) return {format:"gif",width:bytes.readUInt16LE(6),height:bytes.readUInt16LE(8)};
  if (bytes.length >= 30 && bytes.toString("ascii",0,4)==="RIFF" && bytes.toString("ascii",8,12)==="WEBP") {
    const kind=bytes.toString("ascii",12,16);
    if(kind==="VP8X") return {format:"webp",width:1+bytes.readUIntLE(24,3),height:1+bytes.readUIntLE(27,3)};
    if(kind==="VP8 " && bytes[23]===0x9d && bytes[24]===1 && bytes[25]===0x2a) return {format:"webp",width:bytes.readUInt16LE(26)&0x3fff,height:bytes.readUInt16LE(28)&0x3fff};
    if(kind==="VP8L" && bytes[20]===0x2f) { const n=bytes.readUInt32LE(21); return {format:"webp",width:(n&0x3fff)+1,height:((n>>>14)&0x3fff)+1}; }
  }
  if (bytes.length >= 4 && bytes[0]===0xff && bytes[1]===0xd8) {
    let i=2;
    while(i+4<bytes.length){
      if(bytes[i++]!==0xff) break;
      while(bytes[i]===0xff) i++;
      const marker=bytes[i++]!;
      if(marker===0xd9||marker===0xda) break;
      if(marker===0x01||marker>=0xd0&&marker<=0xd7) continue;
      if(i+2>bytes.length) break;
      const length=bytes.readUInt16BE(i);
      if(length<2||i+length>bytes.length) break;
      if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker) && length>=7)
        return {format:"jpeg",width:bytes.readUInt16BE(i+5),height:bytes.readUInt16BE(i+3)};
      i+=length;
    }
  }
}

export function safeProbeTarget(raw: string, site: URL): { url: URL; localOnly: boolean } | undefined {
  if (!raw || /[\s\\\u0000-\u001f\u007f]/.test(raw) || raw.startsWith("//")) return;
  let url: URL;
  try { url=new URL(raw,site); } catch { return; }
  if (!["http:","https:"].includes(url.protocol) || url.username || url.password || url.hash) return;
  const localOnly=loopback.has(site.hostname)&&loopback.has(url.hostname)&&site.protocol===url.protocol&&site.port===url.port;
  if(localOnly) {
    // Only anonymous, explicitly public static/media paths on the configured development site.
    if (/%(?:2e|2f|5c)/i.test(url.pathname) || !/^\/(?:images\/[^?#]+|uploads\/[^?#]+|api\/media\/files\/[a-zA-Z0-9-]{1,100}|favicon\.(?:ico|png))$/.test(url.pathname)) return;
  } else if(loopback.has(url.hostname) || url.port || (isIP(url.hostname) && !isPublicIpv4(url.hostname)) || url.hostname.includes(":")) return;
  return {url,localOnly};
}

type ResponseSample = { status: number; contentType: string; bytes: Buffer; location?: string };
function sample(url: URL, address: string, timeout: number): Promise<ResponseSample> {
  return new Promise((resolve,reject)=>{
    let done=false;
    const req=(url.protocol==="https:"?httpsRequest:httpRequest)({
      protocol:url.protocol,hostname:address,port:url.port||undefined,method:"GET",path:url.pathname+url.search,
      ...(url.protocol==="https:" && !isIP(url.hostname) ? {servername:url.hostname} : {}),
      headers:{Host:url.host,Accept:"image/*","User-Agent":"ContentFlow-SEO-Image-Check/1.0",Range:"bytes=0-"+(MAX_BYTES-1)},
    },res=>{
      const chunks:Buffer[]=[];let size=0;
      const finish=()=>{
        if(done)return;done=true;clearTimeout(timer);
        resolve({status:res.statusCode??0,contentType:String(res.headers["content-type"]??"").split(";")[0]!.toLowerCase().trim(),bytes:Buffer.concat(chunks),location:res.headers.location});
        res.destroy();
      };
      if((res.statusCode??0)>=300 || !String(res.headers["content-type"]??"").toLowerCase().startsWith("image/")) {finish();return;}
      res.on("data",(chunk:Buffer)=>{const next=chunk.subarray(0,MAX_BYTES-size);chunks.push(next);size+=next.length;if(size>=MAX_BYTES)finish();});
      res.on("end",finish);
      res.on("error",err=>{if(!done){done=true;clearTimeout(timer);reject(err);}});
    });
    const timer=setTimeout(()=>{if(!done){done=true;req.destroy();reject(new Error("Timed out"));}},Math.max(1,timeout));
    req.on("error",err=>{if(!done){done=true;clearTimeout(timer);reject(err);}});
    req.end();
  });
}

const cache = new Map<string,{result:SocialImageProbe;expires:number}>();
const running = new Map<string,Promise<SocialImageProbe>>();
export async function probeSocialImage(raw:string,siteUrl:string):Promise<SocialImageProbe> {
  const site=new URL(siteUrl), initial=safeProbeTarget(raw,site);
  if(!initial)return current({status:"warning",detail:"URL is invalid, private, or outside the permitted public image paths."});
  const key=initial.url.href+"|"+site.origin;
  const hit=cache.get(key);if(hit&&hit.expires>Date.now())return hit.result;
  const pending=running.get(key);if(pending)return pending;
  if(running.size>=4)return current({status:"unavailable",detail:"Image checker is busy; try again shortly."});
  const work=(async()=>{
    const deadline=Date.now()+6000;
    let target=initial;
    try {
      for(let redirects=0;redirects<=2;redirects++){
        let address: string;
        if(target.localOnly)address="127.0.0.1";
        else if(isPublicIpv4(target.url.hostname))address=target.url.hostname;
        else {
          let timer:ReturnType<typeof setTimeout>|undefined;
          const records=await Promise.race([lookup(target.url.hostname,{family:4,all:true}),
            new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error("DNS timeout")),Math.max(1,deadline-Date.now()));})]).finally(()=>{if(timer)clearTimeout(timer);});
          if(!records.length||records.some(record=>!isPublicIpv4(record.address)))return current({status:"warning",detail:"Host did not resolve exclusively to public IPv4 addresses."});
          address=records[0]!.address;
        }
        if(deadline<=Date.now())throw new Error("Timeout");
        const res=await sample(target.url,address,deadline-Date.now());
        if(res.status>=300&&res.status<400&&res.location) {
          const next=safeProbeTarget(new URL(res.location,target.url).href,site);
          if(!next||redirects===2||(!target.localOnly&&next.localOnly) || target.url.protocol==="https:"&&next.url.protocol!=="https:")return current({status:"warning",detail:"Redirect cannot be safely verified."});
          target=next;continue;
        }
        if(res.status<200||res.status>=300)return current({status:"warning",detail:"Anonymous image request returned HTTP "+res.status+". Retry if the issue is temporary.",localOnly:target.localOnly});
        if(!res.contentType.startsWith("image/"))return current({status:"warning",detail:"Response did not declare an image content type.",contentType:res.contentType,localOnly:target.localOnly});
        const size=imageDimensions(res.bytes);
        if(!size||!size.width||!size.height)return current({status:"warning",detail:"Image dimensions could not be verified from the bounded sample (format may be unsupported).",contentType:res.contentType,localOnly:target.localOnly});
        if(res.contentType!=="image/"+size.format && !(size.format==="jpeg"&&res.contentType==="image/jpg"))return current({status:"warning",detail:"Declared image type does not match the sampled file header.",contentType:res.contentType,width:size.width,height:size.height,localOnly:target.localOnly});
        return current({status:target.localOnly?"warning":"ok",detail:target.localOnly?"Image is accessible locally, not to external crawlers.":"Anonymous image response and header dimensions verified; crawler-specific access is not guaranteed.",contentType:res.contentType,width:size.width,height:size.height,localOnly:target.localOnly});
      }
    } catch {return current({status:"unavailable",detail:"Network or DNS check was unavailable; retry later."});}
    return current({status:"warning",detail:"Image redirect could not be verified."});
  })();
  running.set(key,work);
  try {const result=await work;if(cache.size>=128)cache.delete(cache.keys().next().value!);cache.set(key,{result,expires:Date.now()+(result.status==="ok"?300000:30000)});return result;}
  finally {running.delete(key);}
}
