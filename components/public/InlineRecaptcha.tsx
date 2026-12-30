"use client";

import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { mountRecaptchaCheckbox, type RecaptchaCheckboxSize } from "./recaptcha";
import { PublicThemeContext } from "./PublicThemeBranding";
import styles from "./InlineRecaptcha.module.css";

export function InlineRecaptcha({ siteKey, onToken, fullWidth = false }: { siteKey: string; onToken: (token: string) => void; fullWidth?: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  const node = useRef<HTMLDivElement>(null);
  const dark = useContext(PublicThemeContext);
  const theme = dark ? "dark" : "light";
  const [size, setSize] = useState<RecaptchaCheckboxSize>();
  const [scale, setScale] = useState(1);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => {
      const width = element.clientWidth;
      setSize(fullWidth ? "normal" : width > 0 && width < 305 ? "compact" : "normal");
      if (fullWidth && width > 0) setScale(width / 302);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [fullWidth]);

  useEffect(() => {
    if (!node.current || !size) return;
    setFailed(false);
    // Google cannot change the theme or size of an existing classic widget.
    // Reset and render a fresh widget; a token issued for the old widget is discarded.
    return mountRecaptchaCheckbox(node.current, siteKey, { theme, size }, onToken, () => setFailed(true));
  }, [siteKey, theme, size, onToken, attempt]);

  return <div ref={frame} className={styles.root} data-full-width={fullWidth || undefined}>
    <div className={fullWidth ? styles.viewport : undefined} style={fullWidth ? {height: 76 * scale} : undefined}>
      <div ref={node} className={styles.widget} data-widget-theme={theme}
        style={fullWidth ? {width: 304, height: 78, transform: `scale(${scale})`, transformOrigin: "top left"} : undefined}
        aria-label="Google reCAPTCHA verification" />
    </div>
    {failed && <div role="alert">Security verification could not load. <button type="button" onClick={() => setAttempt(value => value + 1)}>Retry verification</button></div>}
  </div>;
}
