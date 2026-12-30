const unavailable = "Not available";

function text(value: unknown, limit = 100) {
  if (typeof value !== "string") return "";
  const result = value.trim();
  if (!result || result.length > limit || /[\u0000-\u001f\u007f]/.test(result) || /^(?:unknown|not available|n\/a)$/i.test(result)) return "";
  return result;
}

function shortDeviceId(value: unknown) {
  // This is an app-generated pseudonymous identifier, not a serial number.
  // Do not expose or search the full identifier even to administrators.
  return typeof value === "string" && /^[a-zA-Z0-9_-]{12,128}$/.test(value)
    ? value.slice(0, 8) + "…"
    : "";
}

/** Project the already-redacted admin audit DTO into bounded display/search
 * values. Missing historical values remain missing; IP does not imply place. */
export function displaySecurityActivity(raw: unknown, canManage: boolean) {
  if (!canManage) return null;
  const fields = raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown> : {};
  const deviceType = text(fields.deviceType);
  const operatingSystem = text(fields.operatingSystem);
  const browserName = text(fields.browser);
  const browserVersion = typeof fields.browserVersion === "string" && /^\d{1,10}(?:\.\d{1,10}){0,3}$/.test(fields.browserVersion) ? fields.browserVersion : "";
  const browser = browserName ? [browserName, browserVersion].filter(Boolean).join(" ") : "";
  const locationParts = [text(fields.city), text(fields.region), text(fields.country)].filter(Boolean);
  const location = fields.ipScope === "private" ? "" : locationParts.filter((part, index) =>
    locationParts.findIndex(other => other.toLowerCase() === part.toLowerCase()) === index).join(", ");
  const locationSource = location ? text(fields.locationSource) : "";
  const ipScope = fields.ipScope === "private" ? "Private / local IP"
    : fields.ipScope === "public" ? "Public IP" : "";
  const status = fields.status === "success" ? "Success" : fields.status === "failed" ? "Failed" : unavailable;
  const statusTone = fields.status === "success" ? "active" : fields.status === "failed" ? "inactive" : "";
  const riskReason = text(fields.riskReason, 200);
  const deviceId = shortDeviceId(fields.deviceId);
  const sessionId = typeof fields.sessionId === "number" && Number.isSafeInteger(fields.sessionId) && fields.sessionId > 0
    ? String(fields.sessionId) : "";
  return {
    deviceType: deviceType || unavailable,
    operatingSystem: operatingSystem || unavailable,
    browser: browser || unavailable,
    location: location || unavailable,
    locationSource,
    ipScope,
    status,
    statusTone,
    riskReason,
    deviceId: deviceId || unavailable,
    sessionId: sessionId || unavailable,
    search: [deviceType, operatingSystem, browser, location, locationSource, ipScope, status, riskReason, deviceId, sessionId].filter(Boolean).join(" ")
  };
}


/** Keep the table compact without inventing missing historical evidence. */
export function securityActivityCell(value: string | undefined) {
  return value && value !== unavailable ? value : "—";
}

/** Show the location column only when a row has genuine projected location data. */
export function hasSecurityLocation(activity: ReturnType<typeof displaySecurityActivity> | undefined) {
  return Boolean(activity && activity.location !== unavailable);
}