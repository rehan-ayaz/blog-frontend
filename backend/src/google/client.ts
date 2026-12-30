import { createHash, createHmac, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { z } from "zod";
import { env } from "../config/env.js";
import { slotSize, type GoogleResource, type GoogleService } from "./contracts.js";

const scopes: Record<GoogleService, string> = {
  search_console: "https://www.googleapis.com/auth/webmasters.readonly",
  ga4: "https://www.googleapis.com/auth/analytics.readonly",
  adsense: "https://www.googleapis.com/auth/adsense.readonly",
  ad_manager: "https://www.googleapis.com/auth/admanager.readonly"
};

export const googleEnabled: Record<GoogleService, boolean> = {
  search_console: env.GOOGLE_SEARCH_CONSOLE_API_ENABLED,
  ga4: env.GA4_API_ENABLED,
  adsense: env.GOOGLE_ADSENSE_API_ENABLED,
  ad_manager: env.GOOGLE_AD_MANAGER_API_ENABLED
};

export class GoogleError extends Error {
  constructor(public readonly code: string, public readonly httpStatus: number, message: string) {
    super(message);
  }
}

export const newOAuthState = () => randomBytes(32).toString("base64url");
const signState = (purpose: string, state: string) => createHmac("sha256", env.SESSION_SECRET).update(`${purpose}:${state}`).digest("base64url");
export const stateDigest = (state: string) => signState("state", state);
const verifier = (state: string) => signState("pkce", state);
const tokenKey = Buffer.from(env.TOKEN_ENCRYPTION_KEY, "hex");

export function sealGoogleToken(token: string, service: GoogleService, subject: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", tokenKey, iv);
  cipher.setAAD(Buffer.from(`google:refresh:v1:${service}:${subject}`));
  const value = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), value].map((part) => Buffer.isBuffer(part) ? part.toString("base64url") : part).join(".");
}

export function openGoogleToken(value: string, service: GoogleService, subject: string): string {
  const [version, iv, tag, ciphertext, extra] = value.split(".");
  if (version !== "v1" || !iv || !tag || !ciphertext || extra !== undefined) throw new Error("Invalid token envelope");
  const decipher = createDecipheriv("aes-256-gcm", tokenKey, Buffer.from(iv, "base64url"), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(`google:refresh:v1:${service}:${subject}`));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
}

function credentials() {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REDIRECT_URI) {
    throw new GoogleError("oauth_unavailable", 503, "Google OAuth is not configured on the backend.");
  }
  return { client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: env.GOOGLE_REDIRECT_URI };
}

export function authorizeUrl(service: GoogleService, state: string) {
  const { client_id, redirect_uri } = credentials();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id, redirect_uri, state, response_type: "code", access_type: "offline", prompt: "consent select_account",
    scope: `openid email ${scopes[service]}`,
    code_challenge: createHash("sha256").update(verifier(state)).digest("base64url"), code_challenge_method: "S256"
  }).toString();
  return url.toString();
}

const tokenSchema = z.object({
  access_token: z.string().min(1).max(8000),
  refresh_token: z.string().min(1).max(8000).optional(),
  expires_in: z.number().int().positive().max(86400),
  refresh_token_expires_in: z.number().int().positive().max(315360000).optional(),
  scope: z.string().max(8000).optional(),
  token_type: z.string().toLowerCase().pipe(z.literal("bearer"))
});
const identitySchema = z.object({ sub: z.string().min(1).max(255), email: z.string().email().max(255), email_verified: z.literal(true) });
const digitId = /^[1-9]\d{0,19}$/;
const adsenseId = /^pub-\d{16}$/;
const apiOrigin = {
  ga: "https://analyticsadmin.googleapis.com/v1beta/",
  adsense: "https://adsense.googleapis.com/v2/",
  gam: "https://admanager.googleapis.com/v1/"
};

import { loadGoogleReport, type ReportDays, type ReportSettings } from "./reporting.js";

type Entry = Record<string, unknown>;
const object = (value: unknown): Entry => value && typeof value === "object" && !Array.isArray(value) ? value as Entry : {};
const entries = (value: unknown): Entry[] => Array.isArray(value) ? value.map(object) : [];
const text = (entry: Entry, key: string) => typeof entry[key] === "string" ? entry[key] as string : "";
const lastPart = (value: string) => value.split("/").at(-1) ?? "";

export class GoogleClient {
  constructor(private readonly send: typeof fetch = fetch) {}

  private async request(url: string, init: RequestInit = {}, tokenRequest = false): Promise<unknown> {
    try {
      const response = await this.send(url, { ...init, redirect: "error", signal: AbortSignal.timeout(7000) });
      if (!response.ok) {
        if (tokenRequest && response.status === 400 && text(object(await response.json().catch(() => ({}))), "error") === "invalid_grant") {
          throw new GoogleError("invalid_grant", 409, "Google authorization expired or was revoked. Reconnect the account.");
        }
        if (response.status === 403) throw new GoogleError("google_access_denied", 422, "Google refused access. Check the enabled API and the Google account's permissions.");
        throw new GoogleError("google_request_failed", 502, "Google could not complete the request.");
      }
      return await response.json();
    } catch (error) {
      if (error instanceof GoogleError) throw error;
      throw new GoogleError("google_unreachable", 502, "Google did not return a usable response.");
    }
  }

  private async token(parameters: Record<string, string>) {
    const body = new URLSearchParams(parameters);
    const result = tokenSchema.safeParse(await this.request("https://oauth2.googleapis.com/token", { method: "POST", body }, true));
    if (!result.success) throw new GoogleError("google_invalid_token_response", 502, "Google returned an incomplete authorization response.");
    return result.data;
  }

  async exchange(service: GoogleService, code: string, state: string) {
    const token = await this.token({ ...credentials(), code, code_verifier: verifier(state), grant_type: "authorization_code" });
    const grantedScopes = [...new Set((token.scope ?? "").split(/\s+/).filter(Boolean))];
    if (!grantedScopes.includes(scopes[service]) || !token.refresh_token) {
      throw new GoogleError("consent_required", 422, "Google did not grant offline access and the required permission. Connect again and grant access.");
    }
    const profile = identitySchema.safeParse(await this.request("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${token.access_token}` }
    }));
    if (!profile.success) throw new GoogleError("google_identity_unavailable", 422, "Google did not return a verified account identity.");
    return { token, refreshToken: token.refresh_token, profile: profile.data, grantedScopes };
  }

  refresh(refresh_token: string) {
    const { client_id, client_secret } = credentials();
    return this.token({ client_id, client_secret, refresh_token, grant_type: "refresh_token" });
  }

  async revoke(token: string): Promise<boolean> {
    try {
      const response = await this.send("https://oauth2.googleapis.com/revoke", {
        method: "POST", body: new URLSearchParams({ token }), redirect: "error", signal: AbortSignal.timeout(4000)
      });
      return response.ok;
    } catch { return false; }
  }

  report(settings: ReportSettings, days: ReportDays, token: string) {
    return loadGoogleReport(settings, days, (url, body) => this.request(url, {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }));
  }

  private async list(url: string, field: string, accessToken: string, pageSize?: number) {
    const result: Entry[] = [];
    const end = Date.now() + 14_000;
    let next = "";
    for (let page = 0; page < 10; page++) {
      const endpoint = new URL(url);
      if (pageSize) endpoint.searchParams.set("pageSize", String(pageSize));
      if (next) endpoint.searchParams.set("pageToken", next);
      const response = object(await this.request(endpoint.toString(), { headers: { Authorization: `Bearer ${accessToken}` } }));
      result.push(...entries(response[field]));
      next = text(response, "nextPageToken");
      if (!next) return result;
      if (Date.now() >= end) break;
    }
    throw new GoogleError("google_directory_limit", 422, "Google returned more resources than could be loaded in this request.");
  }

  async resources(service: GoogleService, accessToken: string, parent?: string): Promise<GoogleResource[]> {
    if (service === "search_console" && !parent) {
      const sites = await this.list("https://www.googleapis.com/webmasters/v3/sites", "siteEntry", accessToken);
      return sites.map((site) => ({ id: text(site, "siteUrl"), label: text(site, "siteUrl"), permission: text(site, "permissionLevel") })).filter((site) => site.id);
    }
    if (service === "ga4" && !parent) {
      const accounts = await this.list(`${apiOrigin.ga}accountSummaries`, "accountSummaries", accessToken, 200);
      return accounts.flatMap((account) => entries(account.propertySummaries).map((property) => ({
        id: lastPart(text(property, "property")),
        label: [text(account, "displayName"), text(property, "displayName")].filter(Boolean).join(" / "),
        accountId: lastPart(text(account, "account"))
      }))).filter(({ id, accountId }) => digitId.test(id) && digitId.test(accountId));
    }
    if (service === "ga4" && parent && digitId.test(parent)) {
      const streams = await this.list(`${apiOrigin.ga}properties/${parent}/dataStreams`, "dataStreams", accessToken, 200);
      return streams.filter((stream) => text(stream, "type") === "WEB_DATA_STREAM").map((stream) => {
        const web = object(stream.webStreamData);
        return { id: lastPart(text(stream, "name")), label: text(stream, "displayName"), measurementId: text(web, "measurementId"), url: text(web, "defaultUri") };
      }).filter(({ id }) => digitId.test(id));
    }
    if (service === "adsense" && !parent) {
      const accounts = await this.list(`${apiOrigin.adsense}accounts`, "accounts", accessToken, 100);
      return accounts.map((account) => ({ id: lastPart(text(account, "name")), label: text(account, "displayName") })).filter(({ id }) => adsenseId.test(id));
    }
    if (service === "adsense" && parent && adsenseId.test(parent)) {
      const sites = await this.list(`${apiOrigin.adsense}accounts/${parent}/sites`, "sites", accessToken, 100);
      return sites.map((site) => ({ id: text(site, "domain").toLowerCase(), label: text(site, "domain"), state: text(site, "state"), autoAds: site.autoAdsEnabled === true })).filter((site) => site.id);
    }
    if (service === "ad_manager" && !parent) {
      const networks = await this.list(`${apiOrigin.gam}networks`, "networks", accessToken, 100);
      return networks.map((network) => ({ id: lastPart(text(network, "name")), label: text(network, "displayName") })).filter(({ id }) => digitId.test(id));
    }
    if (service === "ad_manager" && parent && digitId.test(parent)) {
      const units = await this.list(`${apiOrigin.gam}networks/${parent}/adUnits`, "adUnits", accessToken, 100);
      return units.filter((unit) => text(unit, "status") === "ACTIVE" && text(unit, "parentAdUnit")).flatMap((unit) => {
        const code = text(unit, "adUnitCode");
        const parents = entries(unit.parentPath).slice(1).map((item) => text(item, "adUnitCode"));
        const path = `/${parent}/${[...parents, code].join("/")}`;
        const id = lastPart(text(unit, "name"));
        const sizes = entries(unit.adUnitSizes).flatMap((entry) => {
          const size = slotSize.safeParse(entry.size);
          return size.success && (!entry.environmentType || entry.environmentType === "BROWSER") ? [size.data] : [];
        });
        return digitId.test(id) && sizes.length && path.length <= 512 && /^\/\d+(?:\/[a-zA-Z0-9_.-]+)+$/.test(path)
          ? [{ id, label: text(unit, "displayName") || code, path, sizes }]
          : [];
      });
    }
    throw new GoogleError("invalid_resource", 400, "Select a valid Google resource.");
  }
}
