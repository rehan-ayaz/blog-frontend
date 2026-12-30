"use client";

import { useEffect, useRef, type ReactNode } from "react";
import layout from "./single-post-layout.module.css";

export function StickyPostSidebar({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Keep the CSS sticky offset in sync with responsive widgets, fonts,
    // images and dynamic content without introducing a nested scroll area.
    const measure = () => {
      const size = Math.ceil(element.getBoundingClientRect().height);
      const value = size + "px";
      if (element.style.getPropertyValue("--sidebar-block-size") !== value) {
        element.style.setProperty("--sidebar-block-size", value);
      }
    };

    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  return (
    <aside ref={ref} aria-label="Post sidebar" className={layout.stickySidebar}>
      {children}
    </aside>
  );
}
