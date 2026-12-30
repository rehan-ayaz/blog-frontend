import { internalApiOrigin } from "@/lib/server-api-origin";
import { googleVerificationFilename, isGoogleVerificationFile } from "@/backend/src/google/website-contracts";

export const dynamic = "force-dynamic";
const headers = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

export async function GET(_request: Request, { params }: { params: Promise<{ filename: string }> }) {
  const { filename } = await params;
  if (!googleVerificationFilename.test(filename)) return new Response("", { status: 404, headers });
  const origin = internalApiOrigin;
  try {
    const result = await fetch(new URL("/api/google/verification/" + filename, origin), { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(3000) });
    if (result.status === 404) return new Response("", { status: 404, headers });
    if (result.ok) {
      const content = await result.text();
      if (isGoogleVerificationFile(filename, content)) return new Response(content, { headers });
    }
  } catch { /* Distinguish temporary upstream outages from an unconfigured filename. */ }
  return new Response("", { status: 503, headers });
}
