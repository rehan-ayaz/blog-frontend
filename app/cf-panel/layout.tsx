import type { Metadata } from "next";

export { default } from "@/app/admin/(auth)/layout";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };
