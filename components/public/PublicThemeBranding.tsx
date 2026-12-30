"use client";

import { createContext, useContext, type ImgHTMLAttributes } from "react";
import { resolveThemedSiteLogo, safeBrandImage } from "@/backend/src/site-config";

export const PublicThemeContext = createContext(false);

export function ThemedSiteLogo({ sectionLogo, siteLogo, darkLogo, ...props }: Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  sectionLogo?: string;
  siteLogo?: string;
  darkLogo?: string;
}) {
  const dark = useContext(PublicThemeContext);
  const src = resolveThemedSiteLogo(sectionLogo, siteLogo, darkLogo, dark);
  return src ? <img alt="" {...props} src={src} data-theme-brand={dark && safeBrandImage(darkLogo) ? "dark" : undefined} /> : null;
}
