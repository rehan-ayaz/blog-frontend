// Strict read projection for security audit enrichment. Never expose arbitrary JSON keys.
export type PublicSecurityContext = Partial<{
  deviceType: string; operatingSystem: string; browser: string; browserVersion: string;
  city: string; region: string; country: string; locationSource: string;
  ipScope: "public"|"private"|"unknown"; deviceId: string;
  status: "success"|"failed"; riskReason: string; sessionId: number;
}>;

export function publicSecurityContext(raw: unknown): PublicSecurityContext {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const source=raw as Record<string,unknown>;
  const out:PublicSecurityContext={};
  for (const [key,max] of Object.entries({deviceType:40,operatingSystem:64,browser:64,city:80,region:8}) as
    Array<["deviceType"|"operatingSystem"|"browser"|"city"|"region",number]>) {
    const value=source[key];
    if (typeof value==="string" && value.length>=1 && value.length<=max && !/[\u0000-\u001f\u007f]/.test(value)) out[key]=value;
  }
  if (typeof source.browserVersion==="string" && source.browserVersion.length<=32 && /^\d+(?:\.\d+){0,3}$/.test(source.browserVersion)) out.browserVersion=source.browserVersion;
  if (typeof source.country==="string" && /^[A-Z]{2}$/.test(source.country)) out.country=source.country;
  if (typeof source.locationSource==="string" && source.locationSource.length<=80 && !/[\u0000-\u001f\u007f]/.test(source.locationSource)) out.locationSource=source.locationSource;
  if (source.ipScope==="public" || source.ipScope==="private" || source.ipScope==="unknown") out.ipScope=source.ipScope;
  if (typeof source.deviceId==="string" && /^[a-f0-9]{64}$/.test(source.deviceId)) out.deviceId=source.deviceId;
  if (source.status==="success" || source.status==="failed") out.status=source.status;
  if (typeof source.riskReason==="string" && /^[a-z0-9_]{1,80}$/.test(source.riskReason)) out.riskReason=source.riskReason;
  if (typeof source.sessionId==="number" && Number.isSafeInteger(source.sessionId) && source.sessionId>0) out.sessionId=source.sessionId;
  return out;
}

export function redactAuditRow(row: Record<string,unknown>, canManage: boolean) {
  const {security_context, ...original}=row;
  if (!canManage) return {...original,ip_address:"",...("user_email" in original ? {user_email:null}:{}),...("details" in original?{details:{}}:{})};
  return {...original,security_context:publicSecurityContext(security_context)};
}
