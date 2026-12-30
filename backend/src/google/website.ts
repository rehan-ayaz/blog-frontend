import { Resolver } from "node:dns/promises";
import { pool, query } from "../db/pool.js";
import { env } from "../config/env.js";
import { refreshPublicContent } from "../utils/revalidate.js";
import { GoogleError } from "./client.js";
import type { PublicGoogleConfig } from "./contracts.js";
import { extractVerificationToken, googleVerificationFilename, isGoogleVerificationFile, websiteSettings, type WebsiteCheck, type WebsiteSettings } from "./website-contracts.js";
import { homepageAdSlots, isHomepageAdPosition } from "./homepage-ad-slots.js";

const origin = new URL(env.GOOGLE_SEARCH_CONSOLE_SITE_ORIGIN ?? env.NEXT_PUBLIC_SITE_URL).origin;

export async function saveWebsiteSettings(settings: WebsiteSettings, actor: number) {
  if (settings.service === "search_console" && settings.propertyUrl && new URL(settings.propertyUrl).origin !== origin) {
    throw new GoogleError("property_mismatch", 422, "Use this deployment’s website URL for verification.");
  }
  const client = await pool.connect();
  let updatedAt: string | undefined;
  try {
    await client.query("BEGIN");
    const result = await client.query<{ website_updated_at: string }>(`UPDATE google_integrations SET website_settings=$2::jsonb, website_updated_at=NOW(), website_check=NULL WHERE service=$1 RETURNING website_updated_at`,
      [settings.service, JSON.stringify(settings)]);
    await client.query(`INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details)
      VALUES ($1,'google.website.settings','google_integration',$2,$3::jsonb)`, [actor, settings.service, JSON.stringify({ enabled: settings.enabled })]);
    await client.query("COMMIT");
    updatedAt = result.rows[0]?.website_updated_at;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
  await refreshPublicContent();
  return updatedAt;
}

export async function restoreOAuthSettings(service: WebsiteSettings["service"], actor: number) {
  await query(`WITH changed AS (
    UPDATE google_integrations SET website_settings=NULL, website_updated_at=NULL, website_check=NULL WHERE service=$1 RETURNING service
  ) INSERT INTO audit_logs (user_id, action, entity_type, entity_id)
    SELECT $2,'google.website.restore_oauth','google_integration',service FROM changed`, [service, actor]);
  await refreshPublicContent();
}

export async function checkWebsiteVerification(getSiteConfig: () => Promise<PublicGoogleConfig>) {
  const { rows } = await query<{ website_settings: unknown }>("SELECT website_settings FROM google_integrations WHERE service='search_console'");
  const row = rows[0];
  const result = websiteSettings.safeParse(row?.website_settings);
  if (!row || !result.success || result.data.service !== "search_console" || !result.data.enabled || !result.data.propertyUrl || new URL(result.data.propertyUrl).origin !== origin) {
    throw new GoogleError("invalid_settings", 409, "Save and enable website verification before checking it.");
  }
  const { method, token, propertyUrl, dnsHostname, dnsType, dnsTarget, filename, fileBody } = result.data;
  let status: WebsiteCheck["status"] = "unavailable";
  try {
    if (method === "dns") {
      const resolver = new Resolver({ timeout: 2000, tries: 2 });
      const host = dnsHostname || new URL(propertyUrl).hostname;
      const normalize = (value: string) => value.toLowerCase().replace(/\.$/, "");
      if (dnsType === "cname" && dnsTarget) {
        status = (await resolver.resolveCname(host)).some((record) => normalize(record) === normalize(dnsTarget)) ? "found" : "missing";
      } else {
        const records = await resolver.resolveTxt(host);
        status = records.some((record) => record.join("") === "google-site-verification=" + token) ? "found" : "missing";
      }
    } else if (method === "file" && filename && fileBody) {
      const response = await fetch(origin + "/" + filename, { redirect: "error", signal: AbortSignal.timeout(10000) });
      if (response.status === 404) status = "missing";
      else if (response.ok) {
        const reader = response.body?.getReader();
        let content = "";
        try {
          while (reader && content.length <= 128) {
            const piece = await reader.read();
            if (piece.done) break;
            content += new TextDecoder().decode(piece.value);
          }
          status = content === fileBody ? "found" : "missing";
        } finally { await reader?.cancel(); }
      }
    } else if (method === "ga4" || method === "gtm") {
      const config = await getSiteConfig();
      status = config.analytics && Boolean(config.analytics.gtmId) === (method === "gtm") ? "found" : "missing";
    } else {
      const response = await fetch(`${origin}/`, { redirect: "error", signal: AbortSignal.timeout(10000) });
      if (response.ok) {
        const reader = response.body?.getReader();
        const decoder = new TextDecoder();
        let head = "";
        try {
          while (reader && head.length < 256000 && !/<\/head>/i.test(head)) {
            const piece = await reader.read();
            if (piece.done) break;
            head += decoder.decode(piece.value, { stream: true });
          }
          const boundary = head.search(/<\/head>/i);
          if (boundary !== -1) status = [...head.slice(0, boundary).matchAll(/<meta\s[^<>]+>/gi)]
            .some(([tag]) => extractVerificationToken(tag) === token) ? "found" : "missing";
        } finally { await reader?.cancel(); }
      }
    }
  } catch (error) {
    if (method === "dns" && error && typeof error === "object" && "code" in error && ["ENODATA", "ENOTFOUND"].includes(String(error.code))) status = "missing";
  }
  const check: WebsiteCheck = { status, checkedAt: new Date().toISOString() };
  const saved = await query(`UPDATE google_integrations SET website_check=$1::jsonb WHERE service='search_console' AND website_settings=$2::jsonb`, [JSON.stringify(check), JSON.stringify(row.website_settings)]);
  if (!saved.rowCount) throw new GoogleError("settings_changed", 409, "Settings changed during the check. Try again.");
  return check;
}

export function applyWebsiteSettings(config: PublicGoogleConfig, settings: WebsiteSettings) {
  if (settings.service === "search_console") {
    config.searchConsoleVerification = settings.enabled && settings.method === "meta" && new URL(settings.propertyUrl).origin === origin ? settings.token : null;
  } else if (settings.service === "ga4") {
    const { measurementId, sendPageViews, navigation, outbound, downloads, authEvents, consent, debug } = settings;
    config.analytics = settings.enabled ? { measurementId, sendPageViews, navigation, outbound, downloads, authEvents, consent, debug,
      ...(settings.useGtm ? { gtmId: settings.gtmId } : {}) } : null;
  } else {
    config.placements = config.placements.filter((placement) => placement.provider !== settings.service);
    if (settings.service === "adsense") {
      config.adsenseVerification = settings.verificationMeta && settings.publisherId ? settings.publisherId : null;
      config.adsense = settings.enabled ? { publisherId: settings.publisherId, autoAds: settings.autoAds } : null;
      if (settings.enabled) for (const { id, position, slot, width, height, paragraph, pages, device } of settings.placements.filter((item) => item.enabled)) {
        const fixed = isHomepageAdPosition(position) ? homepageAdSlots[position] : undefined;
        config.placements.push({ provider: "adsense", id, position, slot, paragraph,
          width: fixed?.width ?? width, height: fixed?.height ?? height,
          pages: fixed ? ["/"] : pages, device: fixed ? (fixed.fluid ? "both" : "desktop") : device });
      }
    } else if (settings.enabled) {
      config.adManager = { singleRequest: settings.singleRequest, lazy: settings.lazy, test: settings.test, console: settings.console, ...(settings.deployment === "gtm" && settings.gtmId ? { gtmId: settings.gtmId } : {}) };
      for (const item of settings.placements.filter((placement) => placement.enabled)) {
        const { id, position, paragraph, pages, device, containerId } = item;
        const desktop = item.desktop.length ? item.desktop : settings.defaultSizes;
        const mobile = item.mobile.length ? item.mobile : settings.defaultSizes;
        const tablet = item.tablet.length ? item.tablet : desktop;
        const first = desktop[0] ?? mobile[0];
        if (!first) continue;
        const path = item.path.startsWith(`/${settings.networkCode}/`) ? item.path : `/${settings.networkCode}${item.path}`;
        config.placements.push({ provider: "ad_manager", id, position, paragraph, pages, device, containerId, path, ...first, desktop, tablet, mobile });
      }
    } else {
      delete config.adManager;
    }
  }
}

export async function googleVerificationFile(filename: string) {
  if (!googleVerificationFilename.test(filename)) return null;
  const row = (await query<{ website_settings: unknown }>("SELECT website_settings FROM google_integrations WHERE service='search_console'")).rows[0];
  const parsed = websiteSettings.safeParse(row?.website_settings);
  if (!parsed.success || parsed.data.service !== "search_console") return null;
  const { enabled, method, propertyUrl, filename: savedFilename, fileBody } = parsed.data;
  return enabled && method === "file" && savedFilename === filename && fileBody && isGoogleVerificationFile(filename, fileBody) && new URL(propertyUrl).origin === origin ? fileBody : null;
}

export async function adsTxt() {
  const { rows } = await query<{ service: string; website_settings: unknown }>("SELECT service, website_settings FROM google_integrations WHERE service IN ('adsense', 'ad_manager')");
  const sense = websiteSettings.safeParse(rows.find((row) => row.service === "adsense")?.website_settings);
  const manager = websiteSettings.safeParse(rows.find((row) => row.service === "ad_manager")?.website_settings);
  const { manageAdsTxt, publisherId, existingAdsTxt } = sense.success && sense.data.service === "adsense" ? sense.data : { manageAdsTxt: false, publisherId: "", existingAdsTxt: "" };
  const managerTxt = manager.success && manager.data.service === "ad_manager" ? manager.data.existingAdsTxt ?? "" : "";
  const lines = [...new Set([existingAdsTxt, managerTxt].flatMap((source) => source.trimEnd() ? source.trimEnd().split(/\r?\n/) : []))];
  if (manageAdsTxt && publisherId) {
    const publisher = publisherId.slice(3);
    if (!lines.some((line) => {
      const [seller, account, relationship] = line.split(",").map((value) => value.trim().toLowerCase());
      return seller === "google.com" && account === publisher && relationship === "direct";
    })) lines.push(`google.com, ${publisher}, DIRECT, f08c47fec0942fa0`);
  }
  return lines.length ? `${lines.join("\n")}\n` : "";
}
