import { z } from "zod";

export const designFonts = ["momo", "system", "serif", "mono"] as const;

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i).transform((color) => color.toLowerCase());
const font = z.enum(designFonts);
const darkDefaults = {
  primary: "#2f2fe4",
  accent: "#8491f6",
  heading: "#e8ebf1",
  text: "#c0c8d4",
  muted: "#a0aabb",
  background: "#13161c",
  surface: "#1d222b",
  section: "#1d222b",
  field: "#272d38",
  border: "#343c49",
  overlay: "#10131a",
  overlayText: "#f2f3f6"
};
const websiteDark = z.strictObject({
  primary: hexColor.default(darkDefaults.primary),
  accent: hexColor.default(darkDefaults.accent),
  heading: hexColor.default(darkDefaults.heading),
  text: hexColor.default(darkDefaults.text),
  muted: hexColor.default(darkDefaults.muted),
  background: hexColor.default(darkDefaults.background),
  surface: hexColor.default(darkDefaults.surface),
  section: hexColor.default(darkDefaults.section),
  field: hexColor.default(darkDefaults.field),
  border: hexColor.default(darkDefaults.border),
  overlay: hexColor.default(darkDefaults.overlay),
  overlayText: hexColor.default(darkDefaults.overlayText)
});

const palette = z.object({
  primary: hexColor,
  heading: hexColor,
  text: hexColor,
  background: hexColor,
  surface: hexColor,
  bodyFont: font,
  headingFont: font
}).strict();

export const designSystemSchema = z.object({
  site: palette.extend({
    section: hexColor.default("#fafafa"),
    dark: websiteDark.default(darkDefaults),
    success: hexColor.default("#15803d"),
    danger: hexColor.default("#dc2626"),
    warning: hexColor.default("#a16207")
  }),
  admin: palette.extend({
    followSitePrimary: z.boolean(),
    darkBackground: hexColor,
    darkSurface: hexColor
  })
}).strict();

export type DesignSystem = z.infer<typeof designSystemSchema>;
export type DesignFont = typeof designFonts[number];

export const defaultDesignSystem: DesignSystem = {
  site: {
    primary: "#2f2fe4",
    heading: "#1a1953",
    text: "#8f9bad",
    background: "#ffffff",
    surface: "#ffffff",
    section: "#fafafa",
    dark: darkDefaults,
    success: "#15803d",
    danger: "#dc2626",
    warning: "#a16207",
    bodyFont: "momo",
    headingFont: "momo"
  },
  admin: {
    primary: "#2f2fe4",
    heading: "#1b2034",
    text: "#414b63",
    background: "#f5f6fb",
    surface: "#ffffff",
    followSitePrimary: true,
    darkBackground: "#111827",
    darkSurface: "#192235",
    bodyFont: "momo",
    headingFont: "momo"
  }
};
