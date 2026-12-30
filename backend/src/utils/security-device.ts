import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { FastifyReply, FastifyRequest } from "fastify";
import { env } from "../config/env.js";
import { rateLimitClientKey } from "../plugins/auth-rate-limits.js";

export interface SecurityDeviceContext {
  deviceType?: string;
  operatingSystem?: string;
  browser?: string;
  browserVersion?: string;
  city?: string;
  region?: string;
  country?: string;
  locationSource?: string;
  ipScope?: "public" | "private" | "unknown";
  deviceId?: string;
}

const deviceCookieName = "cf_security_device";
const deviceCookieMaxAge = 30 * 24 * 60 * 60;
const staged = new WeakMap<FastifyRequest, string>();
const emitted = new WeakSet<FastifyRequest>();
const tokenPattern = /^[A-Za-z0-9_-]{43}\.\d{9,11}\.[A-Za-z0-9_-]{43}$/;

function cookieSignature(value: string): string {
  return createHmac("sha256", env.COOKIE_SECRET).update("security-device-cookie:v1\0" + value).digest("base64url");
}

function existingDeviceCookie(req: FastifyRequest): string | undefined {
  const value = req.cookies?.[deviceCookieName];
  if (typeof value !== "string" || !tokenPattern.test(value)) return;
  const [id, timestamp, signature] = value.split(".");
  if (!id || !timestamp || !signature) return;
  const issued = Number(timestamp), now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(issued) || issued > now + 60 || issued <= now - deviceCookieMaxAge) return;
  if (timingSafeEqual(Buffer.from(signature), Buffer.from(cookieSignature(id + "." + timestamp)))) return value;
}

/** Stage a device ID only for an already-authenticated successful sign-in.
 * This does not write a cookie or mutate the request body. */
export function prepareSecurityDevice(req: FastifyRequest): void {
  if (existingDeviceCookie(req) || staged.has(req)) return;
  const raw = randomBytes(32).toString("base64url");
  const token = raw + "." + Math.floor(Date.now() / 1000);
  staged.set(req, token + "." + cookieSignature(token));
}

/** Commit the staged first-party identifier only after the auth transaction
 * succeeded. It is not a session credential and never grants authorization. */
export function securityDeviceCookie(req: FastifyRequest, reply: FastifyReply): void {
  if (existingDeviceCookie(req) || emitted.has(req)) return;
  prepareSecurityDevice(req);
  const value = staged.get(req);
  if (!value) return;
  reply.setCookie(deviceCookieName, value, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api",
    maxAge: deviceCookieMaxAge
  });
  emitted.add(req);
}

function deviceHash(req: FastifyRequest): string | undefined {
  const value = existingDeviceCookie(req) || staged.get(req);
  if (!value) return;
  // Only the one-way pseudonym is stored. Never include the raw cookie or
  // its signature in a security record, log message, or public response.
  return createHmac("sha256", env.COOKIE_SECRET).update("security-device-log:v1\0" + value.split(".")[0]!).digest("hex");
}

function classifyIp(ip: string): SecurityDeviceContext["ipScope"] {
  if (!ip) return "unknown";
  if (isIP(ip) === 4) {
    const [a,b,c] = ip.split(".").map(Number);
    if (a === undefined || b === undefined || c === undefined) return "unknown";
    // Private, loopback, link-local, shared/CGNAT, documentation and
    // non-globally-routable/reserved addresses are not public geolocation.
    if (a === 0 || a === 10 || a === 127 || a >= 224 ||
        a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 ||
        a === 192 && (b === 168 || b === 0 && (c === 0 || c === 2)) ||
        a === 100 && b >= 64 && b <= 127 ||
        a === 198 && (b === 18 || b === 19 || b === 51 && c === 100) ||
        a === 203 && b === 0 && c === 113) return "private";
    return "public";
  }
  if (isIP(ip) === 6) {
    const value = ip.toLowerCase();
    // Only global-unicast assigned space; exclude documentation / test space.
    return /^[23]/.test(value) && !/^(2001:(?:db8|2|10|20)(?::|$)|3fff(?::|$))/.test(value) ? "public" : "private";
  }
  return "unknown";
}

function describeAgent(raw: unknown): SecurityDeviceContext {
  // User-agent hints are inherently self-reported; never persist the complete
  // header, arbitrary substrings, or network identifiers from it.
  if (typeof raw !== "string" || !raw || raw.length > 2048 || /[\x00-\x1f\x7f]/.test(raw)) return {};
  const context: SecurityDeviceContext = {};
  if (/\b(?:bot|crawler|spider|headlesschrome|slurp|curl|wget)\b/i.test(raw) || /(?:bot|crawler|spider)\//i.test(raw)) {
    context.deviceType = "Bot / automated";
  }
  const ipad = /iPad/i.test(raw) || /Macintosh/i.test(raw) && /\bMobile\//i.test(raw);
  if (/Android/i.test(raw)) context.operatingSystem = "Android";
  else if (ipad || /iPhone|iPod/i.test(raw)) context.operatingSystem = "iOS / iPadOS";
  else if (/Windows/i.test(raw)) context.operatingSystem = "Windows";
  else if (/CrOS\b/i.test(raw)) context.operatingSystem = "ChromeOS";
  else if (/Macintosh|Mac OS X/i.test(raw)) context.operatingSystem = "macOS";
  else if (/Linux/i.test(raw)) context.operatingSystem = "Linux";

  if (!context.deviceType) {
    if (ipad || /Tablet|Kindle|Silk\//i.test(raw) || /Android/i.test(raw) && !/Mobile/i.test(raw)) context.deviceType = "Tablet";
    else if (/Mobile|iPhone|iPod|Android|Windows Phone/i.test(raw)) context.deviceType = "Mobile";
    else if (context.operatingSystem) context.deviceType = "Desktop / Laptop";
  }
  const browsers: Array<[string, RegExp]> = [
    ["Edge", /(?:EdgiOS|EdgA|Edg|Edge)\/(\d+(?:\.\d+){0,3})/i],
    ["Opera", /(?:OPR|Opera)\/(\d+(?:\.\d+){0,3})/i],
    ["Samsung Internet", /SamsungBrowser\/(\d+(?:\.\d+){0,3})/i],
    ["Firefox", /(?:Firefox|FxiOS)\/(\d+(?:\.\d+){0,3})/i],
    ["Chrome", /(?:Chrome|CriOS)\/(\d+(?:\.\d+){0,3})/i],
    ["Chromium", /Chromium\/(\d+(?:\.\d+){0,3})/i],
    ["Safari", /Version\/(\d+(?:\.\d+){0,3}).*Safari\//i],
    ["Internet Explorer", /(?:MSIE\s|Trident\/[^;]*;[^)]*rv:)(\d+(?:\.\d+){0,3})/i]
  ];
  for (const [name, pattern] of browsers) {
    const match = pattern.exec(raw);
    if (!match?.[1]) continue;
    context.browser = name;
    if (match[1].length <= 32) context.browserVersion = match[1];
    break;
  }
  return context;
}

/** Call only for security-relevant audit actions. Unknown IPs are represented
 * as an empty string for the existing NOT NULL VARCHAR audit_logs column. */
export function collectSecurityDevice(req: FastifyRequest): { ipAddress: string; context: SecurityDeviceContext } {
  const address = rateLimitClientKey(req);
  const ipAddress = address === "unknown" ? "" : address;
  const ipScope = classifyIp(ipAddress);
  const deviceId = deviceHash(req);
  return {
    ipAddress,
    context: { ...describeAgent(req.headers["user-agent"]), ipScope, ...(deviceId && {deviceId}) }
  };
}
