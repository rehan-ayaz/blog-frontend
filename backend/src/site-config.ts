import { SOCIAL_PLATFORM_IDS } from "./social-platforms.js";
import { z } from "zod";

export function safeSiteHref(value: string | undefined): string | undefined {
  const href = value?.trim();
  if (!href || /[\u0000-\u001f\u007f\\]/.test(href)) return undefined;
  if (href.startsWith("/") && !href.startsWith("//")) return href;
  if (href.startsWith("#") && href.length > 1) return href;
  try {
    const url = new URL(href);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return href;
    if ((url.protocol === "mailto:" || url.protocol === "tel:") && url.pathname) return href;
  } catch {
    return undefined;
  }
  return undefined;
}

export function safeBrandImage(value: string | undefined): string | undefined {
  const href = safeSiteHref(value);
  return href && (href.startsWith("/") || /^https?:\/\//i.test(href)) ? href : undefined;
}

export function resolveSiteLogo(sectionLogo: string | undefined, siteLogo: string | undefined): string | undefined {
  // An explicit empty site logo means hide branding, not restore a stock image.
  if (siteLogo === "") return undefined;
  const custom = safeBrandImage(sectionLogo);
  return (custom && custom !== "/images/logo.svg" ? custom : safeBrandImage(siteLogo)) ?? "/images/logo.svg";
}

export function resolveSiteFavicon(value: string | undefined): string | undefined {
  return value === "" ? undefined : safeBrandImage(value) ?? "/images/favicon.png";
}

// Blank dark branding reuses the resolved light asset, including section overrides.
export function resolveThemedSiteLogo(sectionLogo: string | undefined, siteLogo: string | undefined, darkLogo: string | undefined, dark: boolean): string | undefined {
  return (dark ? safeBrandImage(darkLogo) : undefined) ?? resolveSiteLogo(sectionLogo, siteLogo);
}

export function resolveThemedSiteFavicon(lightFavicon: string | undefined, darkFavicon: string | undefined, dark: boolean): string | undefined {
  return (dark ? safeBrandImage(darkFavicon) : undefined) ?? resolveSiteFavicon(lightFavicon);
}

export function profileHref(value: string | undefined): string | undefined {
  const href = safeSiteHref(value);
  return href && !href.startsWith("#") ? href : undefined;
}

const facebookHosts = new Set(["facebook.com", "www.facebook.com", "m.facebook.com", "web.facebook.com"]);
const facebookNonPagePaths = new Set(["events", "groups", "help", "home.php", "login", "login.php", "marketplace", "pages", "people", "plugins", "reel", "reels", "search", "share", "share.php", "watch"]);

export function facebookPageHref(value: string | undefined): string | undefined {
  const href = safeSiteHref(value);
  if (!href?.startsWith("https://")) return;
  const input = new URL(href);
  if (!facebookHosts.has(input.hostname) || input.port) return;

  const path = input.pathname.replace(/\/$/, "");
  if (path === "/profile.php") {
    const id = input.searchParams.get("id");
    return id && /^\d+$/.test(id) ? `https://www.facebook.com/profile.php?id=${id}` : undefined;
  }

  const slug = /^\/([a-z0-9.]+)$/i.exec(path)?.[1];
  if (slug && !facebookNonPagePaths.has(slug.toLowerCase()) && /[a-z0-9]/i.test(slug)) {
    return `https://www.facebook.com/${slug}`;
  }
  if (/^\/(people|pages)\/[a-z0-9._-]+\/\d+$/i.test(path)) return `https://www.facebook.com${path}`;
}

export function facebookTimelineUrl(value: string, width: number): string | undefined {
  const href = facebookPageHref(value);
  if (!href) return;
  const url = new URL("https://www.facebook.com/plugins/page.php");
  url.search = new URLSearchParams({
    href,
    tabs: "timeline",
    width: String(Math.max(180, Math.min(500, Math.floor(width)))),
    height: "360",
    small_header: "true",
    adapt_container_width: "true",
    hide_cover: "true",
    show_facepile: "false"
  }).toString();
  return url.href;
}

const instagramItemSchema = z.object({
  imageUrl: z.string().min(1).max(500).refine((url) => /^(\/[^/]|https?:\/\/)/i.test(url) && Boolean(safeSiteHref(url)), "Choose an image URL"),
  alt: z.string().max(120),
  href: z.string().max(500).refine((url) => !url || Boolean(profileHref(url)), "Choose a valid destination URL")
});

export type FooterInstagramItem = z.infer<typeof instagramItemSchema>;

/** Keep only real manually selected images; legacy template placeholders are not posts. */
export function manualInstagramItems(items: unknown): FooterInstagramItem[] {
  if (!Array.isArray(items)) return [];
  return items.flatMap(value => {
    const item = instagramItemSchema.safeParse(value);
    return item.success && !/^\/images\/insta\/insta-[1-6]\.jpg$/.test(item.data.imageUrl) ? [item.data] : [];
  }).slice(0, 12);
}

export const socialIconOptions = SOCIAL_PLATFORM_IDS;

export const socialLinkSchema = z.object({
  id: z.string().min(1).max(64),
  platform: z.string().min(1).max(64),
  icon: z.enum(socialIconOptions),
  url: z.string().min(1).max(500),
  enabled: z.boolean().default(true)
});

export const socialLinksSchema = z.array(socialLinkSchema).max(64);

export const subMenuItemSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(80),
  href: z.string().min(1).max(500),
  external: z.boolean().default(false)
});

export const menuItemSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(80),
  href: z.string().min(1).max(500),
  external: z.boolean().default(false),
  enabled: z.boolean().default(true),
  children: z.array(subMenuItemSchema).max(12).default([])
});

export const headerConfigSchema = z.object({
  logo_url: z.string().min(1).max(500).default("/images/logo.svg"),
  logo_alt: z.string().min(1).max(120).default("ContentFlow"),
  logo_link: z.string().min(1).max(500).default("/"),
  show_search: z.boolean().default(true),
  show_social: z.boolean().default(true),
  show_menu_button: z.boolean().default(true),
  cta_enabled: z.boolean().default(false),
  cta_label: z.string().max(60).default("Subscribe"),
  cta_url: z.string().max(500).default("/contact"),
  cta_external: z.boolean().default(false),
  menu_items: z.array(menuItemSchema).max(16)
});

export const footerColumnSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().min(1).max(80),
  links: z.array(subMenuItemSchema).max(12).default([])
});

export const footerConfigSchema = z.object({
  visible: z.boolean().default(true),
  logo_url: z.string().max(500).default("/images/logo.svg"),
  logo_alt: z.string().max(120).default("ContentFlow"),
  description: z.string().max(500).default(""),
  show_social: z.boolean().default(true),
  show_instagram: z.boolean().default(true),
  instagram_label: z.string().max(80).default("@ContentFlow on Instagram"),
  instagram_url: z.string().max(500).default("#instagram"),
  instagram_items: z.array(instagramItemSchema).max(12).optional(),
  show_facebook: z.boolean().default(false),
  facebook_page_url: z.string().trim().max(500).default("").transform((value, context) => {
    if (!value) return "";
    const href = facebookPageHref(value);
    if (href) return href;
    context.addIssue({ code: "custom", message: "Enter the HTTPS address of a public Facebook Page." });
    return z.NEVER;
  }),
  cta_enabled: z.boolean().default(false),
  cta_title: z.string().max(120).default("Stay updated with ContentFlow"),
  cta_button_label: z.string().max(60).default("Get in Touch"),
  cta_button_url: z.string().max(500).default("/contact"),
  copyright_text: z.string().max(240).default("© 2026 ContentFlow. Editorial Blog & CMS."),
  columns: z.array(footerColumnSchema).max(4).default([])
}).refine((footer) => !footer.show_facebook || Boolean(footer.facebook_page_url), {
  path: ["facebook_page_url"],
  message: "Add a public Facebook Page URL to show the timeline."
});

export const siteContactSchema = z.object({
  phone: z.string().max(80).default("+1-202-555-0135"),
  email: z.string().max(160).default("hello@contentflow.io"),
  location: z.string().max(200).default("California, USA"),
  newsletter_headline: z.string().max(160).default("Subscribe to our newsletter!"),
  about_widget_text: z
    .string()
    .max(500)
    .default(
      "Hello, We’re content writers who are fascinated by content fashion, celebrity and lifestyle. We help clients bring the right content to the right people."
    )
});

export type SocialLinkItem = z.infer<typeof socialLinkSchema>;
export type HeaderConfig = z.infer<typeof headerConfigSchema>;
export type FooterConfig = z.infer<typeof footerConfigSchema>;
export type SiteContactConfig = z.infer<typeof siteContactSchema>;

export const defaultSocialLinks: SocialLinkItem[] = [
  { id: "fb", platform: "Facebook", icon: "facebook", url: "#facebook", enabled: true },
  { id: "x", platform: "X", icon: "x", url: "#x", enabled: true },
  { id: "ig", platform: "Instagram", icon: "instagram", url: "#instagram", enabled: true },
  { id: "yt", platform: "YouTube", icon: "youtube", url: "#youtube", enabled: true }
];

export const defaultHeaderConfig: HeaderConfig = {
  logo_url: "/images/logo.svg",
  logo_alt: "ContentFlow",
  logo_link: "/",
  show_search: true,
  show_social: true,
  show_menu_button: true,
  cta_enabled: false,
  cta_label: "Subscribe",
  cta_url: "/contact",
  cta_external: false,
  menu_items: [
    {
      id: "home",
      label: "Home",
      href: "/",
      external: false,
      enabled: true,
      children: [
        { id: "mag", label: "Magazine", href: "/blog", external: false },
        { id: "insp", label: "Inspiration", href: "/category/inspiration", external: false },
        { id: "life", label: "Lifestyle", href: "/category/lifestyle", external: false }
      ]
    },
    { id: "lifestyle", label: "Lifestyle", href: "/category/lifestyle", external: false, enabled: true, children: [] },
    { id: "inspiration", label: "Inspiration", href: "/category/inspiration", external: false, enabled: true, children: [] },
    { id: "about", label: "About", href: "/about", external: false, enabled: true, children: [] },
    { id: "contact", label: "Contact", href: "/contact", external: false, enabled: true, children: [] }
  ]
};

export const defaultFooterConfig: FooterConfig = {
  visible: true,
  logo_url: "/images/logo.svg",
  logo_alt: "ContentFlow",
  description: "",
  show_social: true,
  show_instagram: true,
  instagram_label: "@ContentFlow on Instagram",
  instagram_url: "#instagram",
  show_facebook: false,
  facebook_page_url: "",
  cta_enabled: false,
  cta_title: "Stay updated with ContentFlow",
  cta_button_label: "Get in Touch",
  cta_button_url: "/contact",
  copyright_text: "© 2026 ContentFlow. Editorial Blog & CMS.",
  columns: []
};

export const defaultSiteContact: SiteContactConfig = {
  phone: "+1-202-555-0135",
  email: "hello@contentflow.io",
  location: "California, USA",
  newsletter_headline: "Subscribe to our newsletter!",
  about_widget_text:
    "Hello, We’re content writers who are fascinated by content fashion, celebrity and lifestyle. We help clients bring the right content to the right people."
};
