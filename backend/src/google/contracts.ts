import { z } from "zod";
import { homepageAdPositions } from "./homepage-ad-slots.js";
import type { WebsiteCheck, WebsiteSettings } from "./website-contracts.js";

export const googleService = z.enum(["search_console", "ga4", "adsense", "ad_manager"]);
export type GoogleService = z.infer<typeof googleService>;
export const googleServices = googleService.options;
export const placementPosition = z.enum(["sidebar", "article_end", "footer"]);
export type PlacementPosition = z.infer<typeof placementPosition>;

const digits = z.string().regex(/^[1-9]\d{0,19}$/);
const analyticsId = z.string().regex(/^G-[A-Z0-9]{5,20}$/);
const publisher = z.string().regex(/^ca-pub-\d{16}$/);
const adsenseAccount = z.string().regex(/^pub-\d{16}$/);
const domain = z.string().max(253).regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i).transform((value) => value.toLowerCase());
export const verificationToken = z.string().regex(/^[a-zA-Z0-9_-]{6,150}$/);
const propertyUrl = z.string().min(1).max(512).refine((value) => {
  if (value.startsWith("sc-domain:")) return domain.safeParse(value.slice(10)).success;
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
});

export const slotSize = z.object({ width: z.number().int().min(1).max(1600), height: z.number().int().min(1).max(1000) });
const placement = slotSize.extend({ position: placementPosition, unitId: digits }).strict();
const placements = z.array(placement).max(placementPosition.options.length).refine((items) => new Set(items.map((item) => item.position)).size === items.length);

export const googleSettings = z.discriminatedUnion("service", [
  z.object({ service: z.literal("search_console"), enabled: z.boolean(), propertyUrl, verificationToken: z.union([verificationToken, z.literal("")]) }).strict(),
  z.object({ service: z.literal("ga4"), enabled: z.boolean(), propertyId: digits, streamId: digits, measurementId: analyticsId, sendPageViews: z.boolean() }).strict(),
  z.object({ service: z.literal("adsense"), enabled: z.boolean(), accountId: adsenseAccount, publisherId: publisher, websiteDomain: domain, autoAds: z.boolean(), placements }).strict(),
  z.object({ service: z.literal("ad_manager"), enabled: z.boolean(), networkCode: digits, placements }).strict()
]);
export type GoogleSettings = z.infer<typeof googleSettings>;
export type GooglePlacement = z.infer<typeof placement>;

const publicPlacement = slotSize.extend({
  position: z.enum(["sidebar", "article_start", "article_inline", "article_end", "footer"]),
  id: z.string().optional(), paragraph: z.number().optional(), pages: z.array(z.string()).optional(),
  device: z.enum(["both", "desktop", "mobile"]).optional()
});

export const publicGoogleConfig = z.object({
  searchConsoleVerification: verificationToken.nullable(),
  adsenseVerification: publisher.nullable().optional(),
  analytics: z.object({ measurementId: analyticsId, sendPageViews: z.boolean(), navigation: z.boolean().optional(), outbound: z.boolean().optional(),
    downloads: z.boolean().optional(), authEvents: z.boolean().optional(), gtmId: z.string().regex(/^GTM-[A-Z0-9]{4,20}$/).optional(),
    consent: z.enum(["required", "consent_mode"]).optional(), debug: z.boolean().optional() }).nullable(),
  adsense: z.object({ publisherId: publisher, autoAds: z.boolean() }).nullable(),
  adManager: z.object({ singleRequest: z.boolean(), lazy: z.boolean(), test: z.boolean(), console: z.boolean(), gtmId: z.string().regex(/^GTM-[A-Z0-9]{4,20}$/).optional() }).optional(),
  placements: z.array(z.discriminatedUnion("provider", [
    publicPlacement.extend({ provider: z.literal("adsense"), position: z.enum([...publicPlacement.shape.position.options, ...homepageAdPositions]), slot: digits }),
    publicPlacement.extend({ provider: z.literal("ad_manager"), path: z.string().max(512).regex(/^\/\d+(?:\/[a-zA-Z0-9_.-]+)+$/),
      containerId: z.string().regex(/^google-ad-[A-Za-z0-9_-]{1,50}$/).optional(), desktop: z.array(slotSize).optional(), tablet: z.array(slotSize).optional(), mobile: z.array(slotSize).optional() })
  ]))
});
export type PublicGoogleConfig = z.infer<typeof publicGoogleConfig>;

export const emptyGoogleConfig: PublicGoogleConfig = { searchConsoleVerification: null, analytics: null, adsense: null, placements: [] };

export interface GoogleResource {
  id: string;
  label: string;
  accountId?: string;
  permission?: string;
  url?: string;
  measurementId?: string;
  state?: string;
  autoAds?: boolean;
  path?: string;
  sizes?: z.infer<typeof slotSize>[];
}

export interface GoogleConnectionSummary {
  googleAccountId: string;
  email: string;
  status: "connected" | "disconnected" | "reauthorization_required";
  grantedScopes: string[];
  connectedAt: string;
  accessTokenExpiresAt: string | null;
  lastTokenRefreshAt: string | null;
}

export interface GoogleIntegrationSummary {
  service: GoogleService;
  available: boolean;
  enabled: boolean;
  lastSyncAt: string | null;
  lastVerifiedAt: string | null;
  connection: GoogleConnectionSummary | null;
  settings: GoogleSettings | null;
  websiteSettings?: WebsiteSettings | null;
  websiteUpdatedAt?: string | null;
  websiteCheck?: WebsiteCheck | null;
  selection: {
    propertyType?: string;
    verificationStatus?: string;
    analyticsAccountId?: string;
    websiteState?: string;
    remoteAutoAds?: boolean | null;
    networkName?: string;
  } | null;
  activity: { operation: string; result: string; finished_at: string }[];
}
