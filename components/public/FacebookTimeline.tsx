"use client";

import { useEffect, useRef, useState } from "react";
import { facebookPageHref, facebookTimelineUrl } from "@/backend/src/site-config";

/** Meta's Page Plugin supports a native width from 180px through 500px.
 * Use the actual available width without stretching the cross-origin frame. */
export function FacebookTimeline({ pageUrl }: { pageUrl: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number>();
  const href = facebookPageHref(pageUrl);

  useEffect(() => {
    const panel = frame.current;
    if (!panel) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      const available = Math.min(500, Math.floor(panel.clientWidth));
      setWidth(available >= 180 ? available : undefined);
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(measure, 150);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedule);
    observer?.observe(panel);
    if (!observer) window.addEventListener("resize", schedule);
    return () => {
      clearTimeout(timer);
      observer?.disconnect();
      if (!observer) window.removeEventListener("resize", schedule);
    };
  }, [href]);

  if (!href) return null;
  const src = width !== undefined ? facebookTimelineUrl(href, width) : undefined;
  return (
    <section className="container-xl w-100 text-center my-4" aria-label="Facebook feed">
      <div ref={frame} className="mx-auto w-100" style={{ maxWidth: 500, minHeight: 360 }}>
        {src && <iframe title="Facebook Page timeline" src={src} width={width} height="360"
          className="d-block w-100 border-0" loading="lazy" referrerPolicy="no-referrer" />}
      </div>
      <a className="btn btn-default mt-3" href={href} target="_blank" rel="noopener noreferrer">Open Facebook Page</a>
    </section>
  );
}