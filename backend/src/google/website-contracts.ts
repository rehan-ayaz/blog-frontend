import { z } from "zod";
import { homepageAdPositions, isHomepageAdPosition } from "./homepage-ad-slots.js";

const text = (limit: number) => z.string().trim().max(limit);
const optionalPattern = (pattern: RegExp, limit: number) => text(limit).refine((value) => !value || pattern.test(value));
const numericId = /^[1-9][0-9]{0,19}$/;
export const googleVerificationFilename = /^google[0-9a-f]{16}\.html$(?![\s\S])/;
export function isGoogleVerificationFile(filename: string, body: string) {
  const expected = 'google-site-verification: ' + filename;
  return googleVerificationFilename.test(filename) && (body === expected || body === expected + '\n' || body === expected + '\r\n');
}
const dnsName = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.?$/i;
const gtmPattern = /^GTM-[A-Z0-9]{4,20}$/;
const gscToken = /^[A-Za-z0-9_-]{6,150}$/;
const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const size = z.object({ width: z.number().int().min(1).max(1600), height: z.number().int().min(1).max(1000) }).strict();
const sizes = z.array(size).max(8).refine((items) => new Set(items.map(({ width, height }) => `${width}x${height}`)).size === items.length);
const target = z.string().max(255).regex(/^\/(?:blog\/[a-z0-9-]+|category\/[a-z0-9-]+)?$/);
export const websitePosition = z.enum(["sidebar", "article_start", "article_inline", "article_end", "footer"]);
const placement = z.object({ id, name: text(100).min(1), enabled: z.boolean(), position: websitePosition,
  paragraph: z.number().int().min(1).max(100).default(2), pages: z.array(target).max(40).default([]),
  device: z.enum(["both", "desktop", "mobile"]).default("both") });
const sensePlacement = placement.merge(size).extend({
  position: z.enum([...websitePosition.options, ...homepageAdPositions]),
  slot: z.string().regex(numericId)
}).strict();
const managerPlacement = placement.extend({ path: z.string().max(400).regex(/^(?:\/[0-9]+)?(?:\/[A-Za-z0-9_.-]+)+$/),
  containerId: z.string().regex(/^google-ad-[A-Za-z0-9_-]{1,50}$/), desktop: sizes, tablet: sizes, mobile: sizes }).strict();
const unique = (items: { id: string }[]) => new Set(items.map((item) => item.id)).size === items.length;
const common = { mode: z.literal("website"), enabled: z.boolean() };
export const websiteSettings = z.discriminatedUnion("service", [
  z.object({ ...common, service: z.literal("search_console"), method: z.enum(["meta", "file", "dns", "ga4", "gtm"]), propertyUrl: text(512), token: optionalPattern(gscToken, 150),
    filename: text(40).optional(), fileBody: z.string().max(128).optional(),
    dnsType: z.enum(["txt", "cname"]).optional(), dnsHostname: optionalPattern(dnsName, 254).optional(),
    dnsTarget: optionalPattern(dnsName, 254).optional() }).strict(),
  z.object({ ...common, service: z.literal("ga4"), measurementId: optionalPattern(/^G-[A-Z0-9]{5,20}$/, 22), gtmId: optionalPattern(gtmPattern, 24),
    method: z.enum(["direct", "gtm", "cms"]).optional(),
    useGtm: z.boolean(), sendPageViews: z.boolean(), navigation: z.boolean(), outbound: z.boolean(), downloads: z.boolean(), authEvents: z.boolean(),
    consent: z.enum(["required", "consent_mode"]), debug: z.boolean() }).strict(),
  z.object({ ...common, service: z.literal("adsense"), publisherId: optionalPattern(/^ca-pub-[0-9]{16}$/, 23), autoAds: z.boolean(), manageAdsTxt: z.boolean(),
    verificationMeta: z.boolean().optional(), existingAdsTxt: z.string().max(32000), placements: z.array(sensePlacement).max(30) }).strict(),
  z.object({ ...common, service: z.literal("ad_manager"), networkCode: optionalPattern(numericId, 20), gpt: z.boolean(), singleRequest: z.boolean(),
    lazy: z.boolean(), test: z.boolean(), console: z.boolean(), deployment: z.enum(["direct", "gtm"]).optional(),
    gtmId: optionalPattern(gtmPattern, 24).optional(), existingAdsTxt: z.string().max(32000).optional(), defaultSizes: sizes, placements: z.array(managerPlacement).max(30) }).strict()
]).superRefine((settings, context) => {
  const add = (field: string, message: string) => context.addIssue({ code: "custom", path: [field], message });
  if (settings.service === "search_console") {
    if (settings.propertyUrl) {
      const url = URL.canParse(settings.propertyUrl) ? new URL(settings.propertyUrl) : null;
      if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== "/") add("propertyUrl", "Use a website root URL without credentials, a query or a fragment.");
      const host = settings.dnsHostname?.toLowerCase().replace(/\.$/, "");
      if (settings.method === "dns" && host && url) {
        const matches = settings.dnsType === "cname"
          ? host.endsWith("." + url.hostname) || (host.startsWith("gv-") && url.hostname.endsWith("." + host.split(".").slice(1).join(".")))
          : host === url.hostname || url.hostname.endsWith("." + host);
        if (!matches) add("dnsHostname", "Use the DNS name supplied by Search Console for this website.");
      }
    }
    if (settings.enabled && !settings.propertyUrl) add("propertyUrl", "Enter the website root URL.");
    if (settings.enabled && (settings.method === "meta" || (settings.method === "dns" && settings.dnsType !== "cname")) && !settings.token) add("token", "Enter the verification token.");
    if (settings.method === "file" && (settings.enabled || settings.filename || settings.fileBody) && !isGoogleVerificationFile(settings.filename ?? "", settings.fileBody ?? "")) add("filename", "Choose the original Google HTML verification file. Its name and contents must match.");
    if (settings.enabled && settings.method === "dns" && settings.dnsType === "cname" && (!settings.dnsHostname || !settings.dnsTarget)) add("dnsTarget", "Enter the name and target Google provided.");
  }
  if (settings.service === "ga4") {
    if (settings.method && settings.useGtm !== (settings.method === "gtm")) add("method", "Select a matching installation method.");
    if (settings.enabled && !settings.measurementId) add("measurementId", "Enter the Measurement ID.");
    if (settings.enabled && settings.useGtm && !settings.gtmId) add("gtmId", "Enter the Google Tag Manager container ID.");
  }
  if (settings.service === "adsense") {
    if (settings.verificationMeta && !settings.publisherId) add("publisherId", "Enter a Publisher ID for the verification meta tag.");
    if (settings.enabled && (!settings.publisherId || (!settings.autoAds && !settings.placements.some((item) => item.enabled)))) add("publisherId", "Enter a Publisher ID and enable Auto Ads or a placement.");
    if (!unique(settings.placements)) add("placements", "Placement IDs must be unique.");
    const homepagePositions = settings.placements.filter((item) => isHomepageAdPosition(item.position));
    if (new Set(homepagePositions.map((item) => item.position)).size !== homepagePositions.length) {
      add("placements", "Only one ad unit can be assigned to each homepage position.");
    }
    if (settings.existingAdsTxt.split(/\r?\n/).some((line) => /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(line))) add("existingAdsTxt", "Use plain-text ads.txt entries.");
  }
  if (settings.service === "ad_manager") {
    if (settings.enabled && settings.deployment === "gtm" && !settings.gtmId) add("gtmId", "Enter the Google Tag Manager container ID.");
    if (settings.existingAdsTxt && /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(settings.existingAdsTxt)) add("existingAdsTxt", "Use plain-text ads.txt entries.");
    if (settings.enabled && (!settings.networkCode || !settings.gpt || !settings.placements.some((item) => item.enabled))) add("networkCode", "Enter the network, enable GPT and enable a placement.");
    if (!unique(settings.placements) || new Set(settings.placements.map((item) => item.containerId)).size !== settings.placements.length) add("placements", "Placement and container IDs must be unique.");
    for (const item of settings.placements) {
      if (/^\/[0-9]+\//.test(item.path) && !item.path.startsWith(`/${settings.networkCode}/`)) add("placements", "Each ad unit path must belong to this network.");
      if (item.enabled && !settings.defaultSizes.length && (!item.desktop.length || !item.mobile.length)) add("placements", "Provide desktop and mobile sizes or set default sizes.");
    }
  }
});

export type WebsiteSettings = z.infer<typeof websiteSettings>;
export type WebsiteService = WebsiteSettings["service"];
export type WebsiteCheck = { status: "found" | "missing" | "unavailable"; checkedAt: string };

export function defaultWebsiteSettings(service: WebsiteService): WebsiteSettings {
  const base = { mode: "website", enabled: false } as const;
  if (service === "search_console") return { ...base, service, method: "meta", propertyUrl: "", token: "" };
  if (service === "ga4") return { ...base, service, measurementId: "", gtmId: "", useGtm: false, sendPageViews: true, navigation: true, outbound: false, downloads: false, authEvents: false, consent: "required", debug: false };
  if (service === "adsense") return { ...base, service, publisherId: "", autoAds: false, manageAdsTxt: false, existingAdsTxt: "", placements: [] };
  return { ...base, service, networkCode: "", gpt: true, singleRequest: false, lazy: true, test: false, console: false, defaultSizes: [{ width: 300, height: 250 }], placements: [] };
}

export function extractVerificationToken(value: string): string {
  const input = value.trim();
  if (!input.startsWith("<")) return input.replace(/^google-site-verification=/, "");
  if (!/^<meta\s[^<>]+\/?>$/i.test(input)) return input;
  const attributes = new Map([...input.matchAll(/\b(name|content)\s*=\s*(["'])(.*?)\2/gi)].map(([, key, , raw]) => [key?.toLowerCase(), raw]));
  return attributes.get("name")?.toLowerCase() === "google-site-verification" ? attributes.get("content") ?? input : input;
}
