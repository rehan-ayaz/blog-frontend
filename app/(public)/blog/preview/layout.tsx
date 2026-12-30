import type { Metadata } from "next";
import { privateRobots } from "@/lib/indexing-policy";

export const metadata: Metadata = { title: "Article Preview", robots: privateRobots };
export default function PreviewLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}