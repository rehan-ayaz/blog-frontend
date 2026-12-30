import { internalApiOrigin } from "@/lib/server-api-origin";
export const dynamic = "force-dynamic";

export async function GET() {
  const origin = internalApiOrigin;
  try {
    const result = await fetch(`${origin}/api/google/ads.txt`, { cache: "no-store", signal: AbortSignal.timeout(3000) });
    if (result.ok) {
      const content = await result.text();
      return new Response(content, { status: content ? 200 : 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
  } catch { /* A temporary API outage is distinguishable from missing ads.txt. */ }
  return new Response("", { status: 503 });
}
