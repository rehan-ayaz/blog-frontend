import type { CSSProperties } from "react";
import { defaultDesignSystem, designSystemSchema, type DesignFont, type DesignSystem } from "@/backend/src/design-system";

const momo = "var(--font-momo, 'Momo Trust Sans'), system-ui, sans-serif";

export const fontOptions: Record<DesignFont, { label: string; family: string }> = {
  momo: { label: "Momo Trust Sans", family: momo },
  system: { label: "System Sans", family: "system-ui, sans-serif" },
  serif: { label: "Georgia", family: "Georgia, 'Times New Roman', serif" },
  mono: { label: "Monospace", family: "ui-monospace, Consolas, monospace" }
};

export function readDesignSystem(value: unknown): DesignSystem {
  const result = designSystemSchema.safeParse(value);
  return result.success ? result.data : defaultDesignSystem;
}

function rgb(color: string) {
  return [1, 3, 5].map((offset) => parseInt(color.slice(offset, offset + 2), 16));
}

function mix(color: string, target: string, amount: number) {
  const other = rgb(target);
  return "#" + rgb(color).map((channel, index) => Math.round(channel * (1 - amount) + other[index]! * amount).toString(16).padStart(2, "0")).join("");
}

function labelColor(color: string) {
  const [r = 0, g = 0, b = 0] = rgb(color).map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#000000" : "#ffffff";
}

type DesignVariables = CSSProperties & Record<`--cf-${string}`, string>;

export function designVariables({ site, admin }: DesignSystem): DesignVariables {
  const primary = admin.followSitePrimary ? site.primary : admin.primary;
  const siteHover = site.primary === defaultDesignSystem.site.primary ? "#162e93" : mix(site.primary, "#0d2450", 0.34);
  const darkHover = site.dark.primary === defaultDesignSystem.site.dark.primary ? "#162e93" : mix(site.dark.primary, site.dark.background, 0.34);
  const adminHover = mix(primary, "#0d2450", 0.27);
  const adminDark = mix(primary, "#ffffff", 0.61);
  const adminDarkHover = mix(adminDark, "#ffffff", 0.24);

  return {
    "--cf-site-primary": site.primary,
    "--cf-site-primary-hover": siteHover,
    "--cf-site-on-primary": labelColor(site.primary),
    "--cf-site-on-primary-hover": labelColor(siteHover),
    "--cf-site-heading": site.heading,
    "--cf-site-text": site.text,
    "--cf-site-background": site.background,
    "--cf-site-surface": site.surface,
    "--cf-site-section": site.section,
    "--cf-site-success": site.success,
    "--cf-site-on-success": labelColor(site.success),
    "--cf-site-danger": site.danger,
    "--cf-site-warning": site.warning,
    "--cf-site-on-warning": labelColor(site.warning),
    "--cf-site-dark-primary": site.dark.primary,
    "--cf-site-dark-hover": darkHover,
    "--cf-site-dark-on-primary": labelColor(site.dark.primary),
    "--cf-site-dark-on-hover": labelColor(darkHover),
    "--cf-site-dark-accent": site.dark.accent,
    "--cf-site-dark-heading": site.dark.heading,
    "--cf-site-dark-text": site.dark.text,
    "--cf-site-dark-muted": site.dark.muted,
    "--cf-site-dark-background": site.dark.background,
    "--cf-site-dark-surface": site.dark.surface,
    "--cf-site-dark-section": site.dark.section,
    "--cf-site-dark-field": site.dark.field,
    "--cf-site-dark-border": site.dark.border,
    "--cf-site-overlay": site.dark.overlay,
    "--cf-site-on-overlay": site.dark.overlayText,
    "--cf-site-body-font": fontOptions[site.bodyFont].family,
    "--cf-site-heading-font": fontOptions[site.headingFont].family,
    "--cf-admin-primary": primary,
    "--cf-admin-primary-hover": adminHover,
    "--cf-admin-on-primary": labelColor(primary),
    "--cf-admin-on-primary-hover": labelColor(adminHover),
    "--cf-admin-primary-dark": adminDark,
    "--cf-admin-primary-dark-hover": adminDarkHover,
    "--cf-admin-on-primary-dark": labelColor(adminDark),
    "--cf-admin-on-primary-dark-hover": labelColor(adminDarkHover),
    "--cf-admin-heading": admin.heading,
    "--cf-admin-text": admin.text,
    "--cf-admin-background": admin.background,
    "--cf-admin-surface": admin.surface,
    "--cf-admin-background-dark": admin.darkBackground,
    "--cf-admin-surface-dark": admin.darkSurface,
    "--cf-admin-body-font": fontOptions[admin.bodyFont].family,
    "--cf-admin-heading-font": fontOptions[admin.headingFont].family
  };
}
