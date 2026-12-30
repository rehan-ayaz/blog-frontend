import { parseVital, VitalsAggregator } from "./aggregate";
import { createVitalsFileSink, getVitalsStoragePath } from "./storage";

const maxBodyBytes = 256;
export const runtime = "nodejs";
let writeSummary: ReturnType<typeof createVitalsFileSink> | undefined;
try {
  const directory = getVitalsStoragePath(process.env.CONTENTFLOW_VITALS_DIR);
  if (directory) writeSummary = createVitalsFileSink(directory, () => console.warn("[web-vitals] local aggregate write failed"));
} catch {
  console.warn("[web-vitals] invalid local storage directory; file storage disabled");
}
const aggregator = new VitalsAggregator((summary) => {
  console.info("[web-vitals]", JSON.stringify(summary));
  return writeSummary?.(summary);
});

function response(status: number): Response {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request): Promise<Response> {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return response(403);
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return response(415);
  const length = request.headers.get("content-length");
  if (length && Number(length) > maxBodyBytes) return response(413);

  let input: unknown;
  try {
    if (!request.body) return response(400);
    const reader = request.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let total = 0;
    let json = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBodyBytes) {
          void reader.cancel().catch(() => {});
          return response(413);
        }
        json += decoder.decode(value, { stream: true });
      }
      input = JSON.parse(json + decoder.decode());
    } finally {
      reader.releaseLock();
    }
  } catch {
    return response(400);
  }

  const metric = parseVital(input);
  if (!metric) return response(400);
  const accepted = aggregator.record(metric);
  await aggregator.settleReport();
  if (!accepted) return response(429);
  // Forward only the validated metric, with no browser headers, cookies, or identifiers.
  // Existing tests and local file summaries remain isolated.
  if(process.env.NODE_ENV!=="test"){
    const configured=process.env.API_INTERNAL_URL||process.env.CONTENTFLOW_API_FORWARD_URL||process.env.NEXT_PUBLIC_API_URL||(process.env.NODE_ENV==="development"?"http://127.0.0.1:4000":undefined);
    if(configured){
      try{
        const url=new URL(configured);
        if(!["http:","https:"].includes(url.protocol)||url.username||url.password||url.pathname!=="/"||url.search||url.hash)throw Error("Invalid metrics origin");
        const result=await fetch(new URL("/api/vitals",url),{method:"POST",body:JSON.stringify(metric),headers:{"Content-Type":"application/json"},credentials:"omit",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(1800)});
        if(result.status===429)return response(429);
        if(result.status!==202)return response(503);
      }catch{return response(503)}
    }else if(process.env.NODE_ENV==="production")return response(503);
  }
  return response(202);
}
