import type { Metadata } from "next";
import { privateRobots } from "@/lib/indexing-policy";

export const metadata: Metadata = { robots: privateRobots };
export default function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}