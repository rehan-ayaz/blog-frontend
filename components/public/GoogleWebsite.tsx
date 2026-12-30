"use client";

import { createContext, Suspense, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePathname, useSearchParams } from "next/navigation";
import Script from "next/script";
import type { PublicGoogleConfig } from "@/backend/src/google/contracts";
import { homepageAdSlots, isHomepageAdPosition, type HomepageAdPosition } from "@/backend/src/google/homepage-ad-slots";
import { googleAuthEventKey } from "./google-auth-event";

type Preference = { analytics: boolean; advertising: boolean };
type Ad = PublicGoogleConfig["placements"][number];
type Size = [number, number];
type AdManagerSlot = { addService(service: unknown): AdManagerSlot; defineSizeMapping(mapping: unknown): AdManagerSlot };
type AdManagerTag = {
  cmd: { push(command: () => void): void };
  setConfig(config: { safeFrame: { forceSafeFrame: boolean }; singleRequest?: boolean; lazyLoad?: object }): void;
  defineSlot(path: string, size: Size | Size[], id: string): AdManagerSlot | null;
  sizeMapping(): { addSize(viewport: Size, slots: Size[]): unknown; build(): unknown };
  pubads(): unknown;
  enableServices(): void;
  display(id: string): void;
  destroySlots(slots: AdManagerSlot[]): void;
  openConsole?(): void;
};

const browser = () => window as Window & {
  dataLayer?: unknown[];
  gtag?: typeof gtag;
  adsbygoogle?: { push(value: object): void };
  googletag?: AdManagerTag;
};

const storageKey = "contentflow-privacy-v1";
const off: Preference = { analytics: false, advertising: false };
const GoogleWebsiteContext = createContext<{
  config: PublicGoogleConfig;
  adsAllowed: boolean;
  previewAds: boolean;
  openPreferences: () => void;
  hasOptionalServices: boolean;
  consent: Preference;
} | null>(null);

function readPreferences(): Preference | null {
  try {
    const value = window.localStorage.getItem(storageKey);
    if (!value) return null;
    const parsed = JSON.parse(value);
    return { analytics: parsed?.analytics === true, advertising: parsed?.advertising === true };
  } catch {
    return null;
  }
}

function gtag(..._args: unknown[]) {
  const site = browser();
  site.dataLayer ??= [];
  // Google tag expects the original Arguments object, as in its documented bootstrap.
  // eslint-disable-next-line prefer-rest-params
  site.dataLayer.push(arguments);
}

// Bootstrap a shared GTM container only once. Each service remains consent-gated.
const bootstrappedGtm = new Set<string>();
function bootstrapGtm(id: string) {
  if (bootstrappedGtm.has(id)) return;
  bootstrappedGtm.add(id);
  const site = browser();
  site.dataLayer ??= [];
  site.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
}

function AdManagerGtmLoader({ id, nonce }: { id: string; nonce?: string }) {
  useEffect(() => {
    bootstrapGtm(id);
    const site = browser();
    site.dataLayer ??= [];
    site.dataLayer.push({ event: "contentflow_ad_manager_ready", contentflow_advertising_consent: true });
  }, [id]);
  return <Script src={`https://www.googletagmanager.com/gtm.js?id=${id}`} nonce={nonce} />;
}

function AnalyticsTag({ analytics, nonce }: { analytics: NonNullable<PublicGoogleConfig["analytics"]>; nonce?: string }) {
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? "";
  const previous = useRef<{ id: string; path: string; search: string }>(null);

  function send(name: string, detail: Record<string, string | boolean> = {}) {
    const flags = { ...detail, ...(analytics.debug ? { debug_mode: true } : {}) };
    if (analytics.gtmId) {
      const site = browser();
      site.dataLayer ??= [];
      site.dataLayer.push({ event: `contentflow_${name}`, ...flags });
    } else gtag("event", name, { send_to: analytics.measurementId, ...flags });
  }

  useEffect(() => {
    const { measurementId, sendPageViews, gtmId, consent } = analytics;
    const site = browser();
    site.gtag ??= gtag;
    const page = new URL(pathname, window.location.origin).href;
    const id = gtmId ?? measurementId;
    if (previous.current?.id !== id) {
      if (consent === "consent_mode") gtag("consent", "default", { analytics_storage: "granted", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" });
      if (gtmId) {
        site.dataLayer ??= [];
        bootstrapGtm(gtmId);
      } else {
        gtag("js", new Date());
        gtag("config", measurementId, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false, page_location: page });
      }
    }
    if (sendPageViews && (!previous.current || previous.current.id !== id ||
      (analytics.navigation !== false && (previous.current.path !== page || previous.current.search !== search)))) {
      let referrer = previous.current?.path ?? document.referrer;
      if (referrer && URL.canParse(referrer)) {
        const url = new URL(referrer);
        referrer = `${url.origin}${url.pathname}`;
      }
      send("page_view", { page_location: page, page_referrer: referrer });
    }
    previous.current = { id, path: page, search };
    try {
      const event = sessionStorage.getItem(googleAuthEventKey);
      sessionStorage.removeItem(googleAuthEventKey);
      if (analytics.authEvents && (event === "login" || event === "sign_up")) send(event);
    } catch { /* Optional local browser storage may be disabled. */ }
  }, [analytics, pathname, search]);

  useEffect(() => {
    if (!analytics.outbound && !analytics.downloads) return;
    function click(event: MouseEvent) {
      const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!anchor || !URL.canParse(anchor.href)) return;
      const url = new URL(anchor.href);
      if (url.protocol !== "https:" && url.protocol !== "http:") return;
      const extension = /\.(pdf|docx?|xlsx?|pptx?|zip|csv|mp3|mp4|wav|txt|epub)$/i.exec(url.pathname)?.[1];
      if (analytics.downloads && (anchor.hasAttribute("download") || extension)) send("file_download", { file_extension: extension ?? "other" });
      if (analytics.outbound && url.origin !== location.origin) send("click", { outbound: true, link_domain: url.hostname });
    }
    document.addEventListener("click", click);
    return () => document.removeEventListener("click", click);
  }, [analytics]);

  const url = analytics.gtmId ? `gtm.js?id=${analytics.gtmId}` : `gtag/js?id=${analytics.measurementId}`;
  return <Script src={`https://www.googletagmanager.com/${url}`} nonce={nonce} />;
}

export function useIntegrationConsent() {
  return useContext(GoogleWebsiteContext)?.consent ?? off;
}

export function GoogleWebsite({ config, nonce, children, legacyProviders = [] }: {
  config: PublicGoogleConfig; nonce?: string; children: ReactNode; legacyProviders?: string[];
}) {
  const pathname = usePathname();
  const [ready, setReady] = useState(false);
  const [preference, setPreference] = useState<Preference>(off);
  const [draft, setDraft] = useState<Preference>(off);
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const hasAnalytics = Boolean(config.analytics || legacyProviders.some(p => p === "google_analytics" || p === "google_tag_manager"));
  const hasAds = Boolean(legacyProviders.includes("meta_pixel") || config.adsense || config.placements.some((ad) => ad.provider === "ad_manager"));
  const previewAds = preview && pathname === "/";
  const adsAllowed = ready && !previewAds && hasAds && preference.advertising && (pathname === "/" || (pathname.startsWith("/blog/") && pathname !== "/blog/preview") || pathname.startsWith("/category/"));
  const eligible = config.placements.filter((ad) => !ad.pages?.length || ad.pages.includes(pathname));

  useEffect(() => {
    setPreview(process.env.NODE_ENV === "development" && new URLSearchParams(window.location.search).get("ad-preview") === "1");
    const stored = readPreferences();
    setPreference(stored ?? off);
    setDraft(stored ?? off);
    setOpen(stored === null);
    setReady(true);
  }, []);

  function openPreferences() {
    setDraft(preference);
    setOpen(true);
    requestAnimationFrame(() => panel.current?.focus());
  }

  function save(value: Preference) {
    try { window.localStorage.setItem(storageKey, JSON.stringify(value)); } catch { /* This page can still honor the choice. */ }
    if ((preference.analytics && !value.analytics) || (preference.advertising && !value.advertising)) {
      window.location.reload();
      return;
    }
    setPreference(value);
    setOpen(false);
  }

  return <GoogleWebsiteContext.Provider value={{ config, adsAllowed, previewAds, openPreferences, hasOptionalServices: hasAnalytics || hasAds, consent: ready && !previewAds ? preference : off }}>
    {children}
    {ready && !previewAds && preference.analytics && config.analytics && <Suspense fallback={null}><AnalyticsTag analytics={config.analytics} nonce={nonce} /></Suspense>}
    {adsAllowed && config.adsense && (config.adsense.autoAds || eligible.some((ad) => ad.provider === "adsense")) && <Script
      src={`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${config.adsense.publisherId}`}
      crossOrigin="anonymous"
      nonce={nonce}
    />}
    {adsAllowed && !(config.adManager?.test && process.env.NODE_ENV === "production") && eligible.some((ad) => ad.provider === "ad_manager") && (
      config.adManager?.gtmId
        ? <AdManagerGtmLoader id={config.adManager.gtmId} nonce={nonce} />
        : <Script src="https://securepubads.g.doubleclick.net/tag/js/gpt.js" nonce={nonce} />
    )}
    {ready && !previewAds && open && (hasAnalytics || hasAds) && <section ref={panel} tabIndex={-1} className="cf-google-privacy" aria-labelledby="google-privacy-title">
      <h2 id="google-privacy-title">Privacy Choices</h2>
      <p>Choose whether to allow optional {legacyProviders.includes("meta_pixel") ? "" : "Google "}analytics and advertising on this site.</p>
      <div className="cf-google-privacy-options">
        {hasAnalytics && <label><input type="checkbox" checked={draft.analytics} onChange={(event) => setDraft({ ...draft, analytics: event.target.checked })} /> Analytics</label>}
        {hasAds && <label><input type="checkbox" checked={draft.advertising} onChange={(event) => setDraft({ ...draft, advertising: event.target.checked })} /> Advertising</label>}
      </div>
      <div className="cf-google-privacy-actions">
        <button type="button" className="cf-google-privacy-button" onClick={() => save(off)}>Reject Optional</button>
        <button type="button" className="btn btn-default" onClick={() => save(draft)}>Save Choices</button>
      </div>
    </section>}
  </GoogleWebsiteContext.Provider>;
}

export function GooglePrivacyChoices({ onOpen }: { onOpen?: () => void } = {}) {
  const site = useContext(GoogleWebsiteContext);
  if (!site || !site.hasOptionalServices) return null;
  return <button type="button" className="cf-google-privacy-link" onClick={() => { onOpen?.(); site.openPreferences(); }}>Privacy Choices</button>;
}

let adManagerEnabled = false;

function ManagedAd({ placement, publisherId, manager, dimensions }: { placement: Ad; publisherId?: string; manager?: PublicGoogleConfig["adManager"]; dimensions: { width: number; height: number } }) {
  const generatedId = `google-ad-${useId().replace(/[^a-z0-9_-]/gi, "")}`;
  const id = placement.provider === "ad_manager" ? placement.containerId ?? generatedId : generatedId;
  const enqueued = useRef(false);
  const { height, width } = placement;
  const responsive = isHomepageAdPosition(placement.position) && homepageAdSlots[placement.position].fluid;

  useEffect(() => {
    const site = browser();
    if (placement.provider === "adsense") {
      if (enqueued.current) return;
      enqueued.current = true;
      site.adsbygoogle ??= [];
      try { site.adsbygoogle.push({}); } catch { /* An unavailable ad should never block the page. */ }
      return;
    }
    const tag = site.googletag ??= { cmd: [] } as unknown as AdManagerTag;
    let disposed = false;
    let slot: AdManagerSlot | null = null;
    tag.cmd.push(() => {
      if (disposed || !document.getElementById(id)) return;
      const asSizes = (items: { width: number; height: number }[] | undefined): Size[] => (items ?? []).map((item) => [item.width, item.height]);
      const desktop = asSizes(placement.desktop);
      const tablet = asSizes(placement.tablet);
      const mobile = asSizes(placement.mobile);
      const sample = manager?.test && process.env.NODE_ENV !== "production";
      const allSizes = [...desktop, ...tablet, ...mobile];
      slot = tag.defineSlot(sample ? "/6355419/Travel/Europe/France/Paris" : placement.path, allSizes.length && !sample ? allSizes : [width, height], id);
      if (!slot) return;
      if (allSizes.length && !sample) {
        const mapping = tag.sizeMapping();
        mapping.addSize([1024, 0], desktop);
        mapping.addSize([768, 0], tablet);
        mapping.addSize([0, 0], mobile);
        slot.defineSizeMapping(mapping.build());
      }
      slot.addService(tag.pubads());
      requestAnimationFrame(() => {
        if (disposed) return;
        if (!adManagerEnabled) {
          tag.setConfig({ safeFrame: { forceSafeFrame: true }, ...(manager ? { singleRequest: manager.singleRequest } : {}), ...(manager?.lazy ? { lazyLoad: {} } : {}) });
          tag.enableServices();
          adManagerEnabled = true;
          if (manager?.console && process.env.NODE_ENV !== "production") tag.openConsole?.();
        }
        tag.display(id);
      });
    });
    return () => {
      disposed = true;
      if (slot) tag.destroySlots([slot]);
    };
  }, [placement, width, height, id, manager]);

  return placement.provider === "adsense"
    ? <ins className="adsbygoogle" style={responsive ? { display: "block", width: "100%" } : { display: "inline-block", ...dimensions }}
      data-ad-client={publisherId} data-ad-slot={placement.slot} data-ad-format={responsive ? "auto" : undefined}
      data-full-width-responsive={responsive ? "true" : undefined} />
    : <div id={id} className="cf-google-ad-unit" style={{ width: dimensions.width, minHeight: dimensions.height }} />;
}

function AdContainer({ placement, publisherId, manager }: { placement: Ad; publisherId?: string; manager?: PublicGoogleConfig["adManager"] }) {
  const container = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const fluid = isHomepageAdPosition(placement.position) && homepageAdSlots[placement.position].fluid;
  useEffect(() => {
    const node = container.current;
    if (!node) return;
    const measure = () => {
      const mobile = window.innerWidth < 768;
      const allowed = placement.device !== "desktop" || !mobile;
      const responsive = placement.provider === "ad_manager" ? mobile ? placement.mobile : window.innerWidth < 1024 ? placement.tablet : placement.desktop : undefined;
      const available = responsive ?? [placement];
      const fits = fluid ? node.clientWidth >= 250 : available.every((item) => node.clientWidth >= item.width);
      const next = allowed && (placement.device !== "mobile" || mobile) && available.length && fits
        ? { width: fluid ? node.clientWidth : Math.max(...available.map((item) => item.width)), height: Math.max(...available.map((item) => item.height)) } : null;
      setSize((current) => current?.width === next?.width && current?.height === next?.height ? current : next);
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(node);
    window.addEventListener("resize", measure);
    return () => { resize.disconnect(); window.removeEventListener("resize", measure); };
  }, [placement, fluid]);

  return <div ref={container} className={size ? "cf-google-ad" : undefined} aria-label={size ? "Advertisement" : undefined}
    style={fluid && size ? { minHeight: size.height } : undefined}>
    {size && <ManagedAd placement={placement} dimensions={size} publisherId={publisherId} manager={manager} />}
  </div>;
}

function placementsFor(config: PublicGoogleConfig, position: Ad["position"], pathname: string) {
  const eligible = config.placements.filter((ad) => ad.position === position && (!ad.pages?.length || ad.pages.includes(pathname)) &&
    (ad.provider === "adsense" ? Boolean(config.adsense) : !(config.adManager?.test && process.env.NODE_ENV === "production")));
  const legacy = eligible.filter((ad) => !ad.id);
  const precedent = legacy.find((ad) => ad.provider === "ad_manager") ?? legacy[0];
  return [...eligible.filter((ad) => ad.id), ...(precedent ? [precedent] : [])];
}

export function GoogleAdPlacement({ position }: { position: Ad["position"] }) {
  const site = useContext(GoogleWebsiteContext);
  const pathname = usePathname();
  if (!site?.adsAllowed) return null;
  return placementsFor(site.config, position, pathname).map((placement) => <AdContainer
    key={`${placement.provider}:${placement.id ?? (placement.provider === "adsense" ? placement.slot : placement.path)}`}
    placement={placement} publisherId={site.config.adsense?.publisherId} manager={site.config.adManager} />);
}

export function HomepageAdPlacement({ position, className = "" }: { position: HomepageAdPosition; className?: string }) {
  const site = useContext(GoogleWebsiteContext);
  const pathname = usePathname();
  if (!site || pathname !== "/") return null;
  const { name, width, height, fluid } = homepageAdSlots[position];
  const wrapperClassName = fluid ? className : `${className} cf-home-ad-sidebar`;
  if (site.previewAds) {
    return <div className={wrapperClassName}>
      <div className="cf-ad-slot-preview"
        data-ad-position={position} style={{ maxWidth: width, minHeight: height }}>
        <strong>Advertisement preview</strong>
        <span>{name} · {width} × {height}</span>
      </div>
    </div>;
  }
  if (!site.adsAllowed || !placementsFor(site.config, position, pathname).length) return null;
  return <div className={wrapperClassName}><GoogleAdPlacement position={position} /></div>;
}

export function GoogleArticleInlineAds() {
  const site = useContext(GoogleWebsiteContext);
  const pathname = usePathname();
  const config = site?.config;
  const enabled = site?.adsAllowed;
  const [mounted, setMounted] = useState<{ element: HTMLElement; placement: Ad }[]>([]);
  useEffect(() => {
    if (!enabled || !config) { setMounted([]); return; }
    const paragraphs = document.querySelectorAll(".post-content > p");
    const entries = placementsFor(config, "article_inline", pathname).flatMap((placement) => {
      const paragraph = paragraphs[(placement.paragraph ?? 2) - 1];
      if (!paragraph) return [];
      const element = document.createElement("div");
      paragraph.after(element);
      return [{ element, placement }];
    });
    setMounted(entries);
    return () => { entries.forEach(({ element }) => element.remove()); };
  }, [pathname, config, enabled]);
  return enabled ? mounted.map(({ element, placement }) => createPortal(<AdContainer placement={placement} publisherId={config?.adsense?.publisherId} manager={config?.adManager} />,
    element, `${placement.provider}:${placement.id}`)) : null;
}
