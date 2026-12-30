import { timingSafeEqual } from "node:crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
  const secret = req.headers.get("x-revalidate-secret");
  const expected = process.env.REVALIDATE_SECRET;
  if (!expected || !secret || Buffer.byteLength(secret) !== Buffer.byteLength(expected) ||
      !timingSafeEqual(Buffer.from(secret), Buffer.from(expected))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { scope?: string; slug?: string } = {};
  try {
    body = (await req.json()) as { scope?: string; slug?: string };
  } catch {
    return NextResponse.json({ error: "Invalid cache refresh request" }, { status: 400 });
  }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid cache refresh request" }, { status: 400 });

  if (body.scope === "post" && typeof body.slug === "string" && /^[a-z0-9-]{1,255}$/.test(body.slug)) {
    revalidateTag(`post:${body.slug}`);
    revalidateTag("posts");
    revalidatePath(`/blog/${body.slug}`);
    revalidatePath("/");
    return NextResponse.json({ revalidated: true, scope: "post", slug: body.slug });
  }

  if (body.scope === "page" && typeof body.slug === "string" && /^[a-z0-9-]{1,255}$/.test(body.slug)) {
    // Page descendants can inherit a breadcrumb or route change from this page.
    revalidateTag("pages");
    revalidatePath(`/${body.slug}`);
    return NextResponse.json({ revalidated: true, scope: "page" });
  }

  if (body.scope === "media") {
    // Media metadata is joined into post and page responses; invalidate only those data tags.
    revalidateTag("posts");
    revalidateTag("pages");
    return NextResponse.json({ revalidated: true, scope: "media" });
  }

  if (body.scope === "settings") {
    revalidateTag("settings");
    revalidateTag("code-manager");
    return NextResponse.json({ revalidated: true, scope: "settings" });
  }

  if (body.scope !== "global") return NextResponse.json({ error: "Invalid cache refresh scope" }, { status: 400 });

  revalidateTag("posts");
  revalidateTag("categories");
  revalidateTag("settings");
  revalidateTag("code-manager");
  revalidateTag("tags");
  revalidateTag("pages");
  revalidateTag("menus");
  revalidatePath("/", "layout");
  return NextResponse.json({ revalidated: true, scope: "global" });
}
