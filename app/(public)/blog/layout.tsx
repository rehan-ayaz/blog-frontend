"use client";

import { useEffect, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { stopReader, stopReaderForNavigation } from "@/components/public/article-reader-playback";

export default function BlogLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  useEffect(() => { stopReaderForNavigation(path); }, [path]);
  useEffect(() => stopReader, []);
  return children;
}
