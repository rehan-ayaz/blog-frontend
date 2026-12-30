import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { env } from "../config/env.js";
import { pool, query } from "../db/pool.js";
import { decryptSecret, encryptSecret, sha256Hex } from "./crypto.js";

export type EmailOAuthProvider = "gmail" | "outlook";
export const isEmailOAuthProvider = (value: unknown): value is EmailOAuthProvider => value === "gmail" || value === "outlook";
const prefix = "/api/admin/settings/smtp/oauth";
export const emailOAuthCallbackPath = (provider: EmailOAuthProvider): string => `${prefix}/${provider}/callback`;
const googleSendScope = "https://www.googleapis.com/auth/gmail.send";
const microsoftSendScope = "https://graph.microsoft.com/Mail.Send";
const gmailSendUrl = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const graphSendUrl = "https://graph.microsoft.com/v1.0/me/sendMail";
const protocolToken = z.string().min(1).max(16384).regex(/^[!-~]+$/);
const emailAddress = z.email().max(254).refine(s => !/[\r\n]/.test(s));
const tokenResponse = z.object({
  access_token: protocolToken,
  refresh_token: protocolToken.optional(),
  expires_in: z.coerce.number().int().min(30).max(172800),
  token_type: z.string().max(24).refine(s => s.toLowerCase() === "bearer"),
  scope: z.string().max(4096).optional()
});
const credentialSchema = z.object({
  accessToken: protocolToken, refreshToken: protocolToken, expiresAt: z.number().int().positive()
});
type Credential = z.infer<typeof credentialSchema>;

type OAuthConfig = {
  provider: EmailOAuthProvider;
  clientId: string;
  clientSecret: string;
  siteOrigin: string;
  redirectUri: string;
  scope: string;
  requireScope: string;
  tokenEndpoint: string;
  authorizeEndpoint: string;
  fingerprint: string;
};

export function emailOAuthConfig(provider: EmailOAuthProvider, values = process.env, site = env.NEXT_PUBLIC_SITE_URL, production = env.NODE_ENV === "production"): OAuthConfig | undefined {
  const key = provider === "gmail" ? "GMAIL" : "OUTLOOK";
  const clientId = values[`CONTENTFLOW_${key}_OAUTH_CLIENT_ID`]?.trim();
  const clientSecret = values[`CONTENTFLOW_${key}_OAUTH_CLIENT_SECRET`]?.trim();
  const callbackOrigin = values.CONTENTFLOW_EMAIL_OAUTH_ORIGIN?.trim();
  if (!clientId || !clientSecret || !callbackOrigin || clientSecret.length < 16 ||
      !protocolToken.safeParse(clientSecret).success || !URL.canParse(callbackOrigin) || !URL.canParse(site)) return;
  const origin = new URL(callbackOrigin);
  const here = new URL(site);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
  if (origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash ||
      origin.origin !== here.origin || !(origin.protocol === "https:" || (!production && local && origin.protocol === "http:"))) return;
  const tenant = values.CONTENTFLOW_OUTLOOK_OAUTH_TENANT?.trim() || "common";
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  if (provider === "outlook" ? !uuid.test(clientId) || !(["common","organizations","consumers"].includes(tenant) || uuid.test(tenant)) :
      !/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) return;
  const authority = "https://login.microsoftonline.com/" + tenant + "/oauth2/v2.0";
  const redirectUri = origin.origin + emailOAuthCallbackPath(provider);
  const requireScope = provider === "gmail" ? googleSendScope : microsoftSendScope;
  const tokenEndpoint = provider === "gmail" ? "https://oauth2.googleapis.com/token" : authority + "/token";
  return {
    provider, clientId, clientSecret, siteOrigin: origin.origin, redirectUri, requireScope, tokenEndpoint,
    scope: provider === "gmail" ? requireScope : "offline_access " + requireScope,
    authorizeEndpoint: provider === "gmail" ? "https://accounts.google.com/o/oauth2/v2/auth" : authority + "/authorize",
    fingerprint: sha256Hex(JSON.stringify([clientId, clientSecret, redirectUri, tokenEndpoint]))
  };
}

export function emailOAuthAuthorizationUrl(config: OAuthConfig, state: string, verifier: string): string {
  const u = new URL(config.authorizeEndpoint);
  u.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.redirectUri, response_type: "code",
    scope: config.scope, state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
    ...(config.provider === "gmail" ? { access_type: "offline", prompt: "consent select_account", include_granted_scopes: "false" } :
      { response_mode: "query", prompt: "select_account" })
  }).toString();
  return u.toString();
}

const randomOpaque = () => randomBytes(32).toString("base64url");
export const oauthOpaque = /^[a-zA-Z0-9_-]{43}$/;
export async function startEmailOAuth(config: OAuthConfig, user: string, sessionBinding: string) {
  const state = randomOpaque(), verifier = randomOpaque(), browser = randomOpaque();
  await query(`INSERT INTO cms_email_oauth_states (provider,user_id,state_hash,browser_hash,config_hash,verifier,expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,now()+interval '8 minutes')
     ON CONFLICT (provider,user_id) DO UPDATE SET state_hash=EXCLUDED.state_hash,browser_hash=EXCLUDED.browser_hash,
       config_hash=EXCLUDED.config_hash,verifier=EXCLUDED.verifier,expires_at=EXCLUDED.expires_at`,
     [config.provider,user,sha256Hex(state),sha256Hex(browser+"."+sessionBinding),config.fingerprint,encryptSecret(verifier)]);
  return { authorizationUrl: emailOAuthAuthorizationUrl(config,state,verifier), browser };
}

class OAuthProblem extends Error {
  constructor(readonly reason: "invalid_grant" | "unavailable" | "scope") { super(reason); }
}

export async function requestEmailOAuthToken(config: OAuthConfig, params: {code:string;verifier:string}|{refreshToken:string}, fetcher = fetch) {
  const body = new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret });
  if ("code" in params) {
    for (const [k,v] of Object.entries({ grant_type: "authorization_code", code: params.code, code_verifier: params.verifier, redirect_uri: config.redirectUri })) body.set(k,v);
  } else {
    body.set("grant_type","refresh_token");
    body.set("refresh_token",params.refreshToken);
    if (config.provider === "outlook") body.set("scope",config.scope);
  }
  const res = await fetcher(config.tokenEndpoint, {
    method:"POST", body, signal:AbortSignal.timeout(7500), redirect:"error",
    headers:{ "accept":"application/json", "content-type":"application/x-www-form-urlencoded" }
  }).catch(() => { throw new OAuthProblem("unavailable"); });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 400 && data && typeof data === "object" && "error" in data && data.error === "invalid_grant")
      throw new OAuthProblem("invalid_grant");
    throw new OAuthProblem("unavailable");
  }
  const response = tokenResponse.safeParse(data);
  if (!response.success) throw new OAuthProblem("unavailable");
  const token = response.data;
  const expected = [config.requireScope.toLowerCase(), ...(config.provider === "outlook" ? ["mail.send"] : [])];
  const scopes = token.scope?.toLowerCase().split(/\s+/).filter(Boolean);
  const implicit = config.provider === "outlook" ? ["offline_access", "openid", "profile", "email"] : [];
  if ((scopes && (!scopes.some(s => expected.includes(s)) || scopes.some(s => !expected.includes(s) && !implicit.includes(s)))) ||
      (!scopes && "code" in params)) throw new OAuthProblem("scope");
  const refreshToken = token.refresh_token ?? ("refreshToken" in params ? params.refreshToken : undefined);
  if (!refreshToken) throw new OAuthProblem("scope");
  return { accessToken:token.access_token,refreshToken,expiresAt:Date.now() + token.expires_in * 1000 };
}

export async function completeEmailOAuthCallback(config: OAuthConfig, user: string, state: string, browser: string, sessionBinding: string,
    input: {code?:unknown;error?:unknown}): Promise<"connected"|"failed"|"declined"|"invalid_state"> {
  if (!oauthOpaque.test(state) || !oauthOpaque.test(browser)) return "invalid_state";
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    // Serialize disconnect with completion, including when the first provider connection doesn't exist yet.
    await db.query("SELECT pg_advisory_xact_lock(1868652401,$1)",[config.provider === "gmail" ? 1 : 2]);
    const res = await db.query<{verifier:string}>(`DELETE FROM cms_email_oauth_states
      WHERE provider=$1 AND user_id=$2 AND state_hash=$3 AND browser_hash=$4 AND config_hash=$5 AND expires_at>now()
      RETURNING verifier`,[config.provider,user,sha256Hex(state),sha256Hex(browser+"."+sessionBinding),config.fingerprint]);
    if (!res.rows[0]) { await db.query("COMMIT"); return "invalid_state"; }
    let result: "connected"|"failed"|"declined" = input.error === "access_denied" ? "declined" : "failed";
    let credential: Credential | undefined;
    if (!input.error && typeof input.code === "string" && protocolToken.max(3000).safeParse(input.code).success) {
      try {
        const verifier = decryptSecret(res.rows[0].verifier);
        if (!oauthOpaque.test(verifier)) throw new OAuthProblem("scope");
        credential = await requestEmailOAuthToken(config,{code:input.code,verifier});
      } catch {
        // Still consume the state if the provider rejects or if token exchange times out.
      }
    }
    if (credential) {
      await db.query(`INSERT INTO cms_email_oauth_connections (provider,revision,config_hash,credential,connected_by)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT (provider) DO UPDATE SET revision=EXCLUDED.revision,
          config_hash=EXCLUDED.config_hash,credential=EXCLUDED.credential,connected_by=EXCLUDED.connected_by,updated_at=now()`,
          [config.provider,randomUUID(),config.fingerprint,encryptSecret(JSON.stringify(credential)),user]);
      result = "connected";
    }
    await db.query("COMMIT");
    return result;
  } catch (e) { await db.query("ROLLBACK").catch(()=>{}); throw e; }
  finally { db.release(); }
}

export async function getOAuthConnection(provider: EmailOAuthProvider) {
  const config = emailOAuthConfig(provider);
  if (!config) return { available:false, connected:false, revision:null };
  const res = await query<{revision:string}>("SELECT revision FROM cms_email_oauth_connections WHERE provider=$1 AND config_hash=$2",[provider,config.fingerprint]);
  const revision = res.rows[0]?.revision ?? null;
  return { available:true, connected:!!revision, revision };
}

export async function disconnectEmailOAuth(provider: EmailOAuthProvider) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(1868652401,$1)",[provider === "gmail" ? 1 : 2]);
    await db.query("DELETE FROM cms_email_oauth_states WHERE provider=$1",[provider]);
    await db.query("DELETE FROM cms_email_oauth_connections WHERE provider=$1",[provider]);
    await db.query("COMMIT");
  } catch (e) { await db.query("ROLLBACK").catch(()=>{}); throw e; }
  finally { db.release(); }
}

async function getCredential(config: OAuthConfig, expectedRevision?: string): Promise<Credential | undefined> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const res = await db.query<{credential:string;revision:string}>(`SELECT credential,revision FROM cms_email_oauth_connections
      WHERE provider=$1 AND config_hash=$2 AND ($3::uuid IS NULL OR revision=$3::uuid) FOR UPDATE`,[config.provider,config.fingerprint,expectedRevision ?? null]);
    let credential: Credential | undefined;
    if (res.rows[0]) {
      credential = credentialSchema.parse(JSON.parse(decryptSecret(res.rows[0].credential)));
      if (credential.expiresAt <= Date.now() + 90000) {
        try {
          credential = await requestEmailOAuthToken(config,{refreshToken:credential.refreshToken});
          await db.query("UPDATE cms_email_oauth_connections SET credential=$2,updated_at=now() WHERE provider=$1",
            [config.provider,encryptSecret(JSON.stringify(credential))]);
        } catch (e) {
          if (!(e instanceof OAuthProblem) || e.reason !== "invalid_grant") throw e;
          credential = undefined;
          await db.query("DELETE FROM cms_email_oauth_connections WHERE provider=$1",[config.provider]);
        }
      }
    }
    await db.query("COMMIT");
    return credential;
  } catch (e) { await db.query("ROLLBACK").catch(()=>{}); throw e; }
  finally { db.release(); }
}

export type EmailOAuthMessage = {recipient:string;subject:string;text:string;html?:string;replyTo?:string;fromEmail?:string;fromName?:string;idempotencyKey?:string};
export type EmailOAuthOutcome = {status:"disabled"|"accepted"|"temporary"|"permanent"|"unknown";provider:EmailOAuthProvider;messageId?:string};
const messageSchema = z.object({
  recipient:emailAddress, replyTo:emailAddress.optional(), fromEmail:emailAddress.optional(),
  fromName:z.string().max(120).optional(), subject:z.string().max(255), text:z.string().max(32000), html:z.string().max(600000).optional(),
  idempotencyKey:z.string().min(1).max(255).optional()
});
const cleaned = (value: string) => value.replace(/[\x00-\x1f\x7f]/g," ").trim();
function headerWords(value: string) {
  const words: string[] = [];
  let text = "";
  for (const c of cleaned(value)) {
    if (Buffer.byteLength(text+c,"utf8")>42) { words.push("=?UTF-8?B?"+Buffer.from(text).toString("base64")+"?="); text=""; }
    text+=c;
  }
  if (text) words.push("=?UTF-8?B?"+Buffer.from(text).toString("base64")+"?=");
  return words.join("\r\n ");
}

export function buildGmailMime(message: EmailOAuthMessage) {
  if (!message.fromEmail) throw new Error("Missing sender");
  const headerAddress = (addr:string) => "<"+emailAddress.parse(addr)+">";
  const boundary = "ContentFlow_" + randomUUID().replace(/-/g,"");
  const base64 = (value:string) => Buffer.from(value,"utf8").toString("base64").match(/.{1,76}/g)?.join("\r\n") ?? "";
  return [
    "From: "+(message.fromName ? headerWords(message.fromName)+" " : "")+headerAddress(message.fromEmail),
    "To: "+headerAddress(message.recipient),
    ...(message.replyTo ? ["Reply-To: "+headerAddress(message.replyTo)] : []),
    "Subject: "+headerWords(message.subject),
    "Date: "+new Date().toUTCString().replace(/GMT$/, "+0000"),
    "Message-ID: <"+(message.idempotencyKey ? sha256Hex(message.idempotencyKey) : randomUUID())+"@"+message.fromEmail.split("@")[1]+">",
    "MIME-Version: 1.0",
    ...(message.html ? [
      "Content-Type: multipart/alternative; boundary=\""+boundary+"\"", "",
      "--"+boundary, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", base64(message.text), "",
      "--"+boundary, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", base64(message.html), "", "--"+boundary+"--", ""
    ] : ["Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", base64(message.text), ""])
  ].join("\r\n");
}

export async function sendEmailOAuthApi(provider: EmailOAuthProvider, accessToken: string, input: EmailOAuthMessage, fetcher = fetch): Promise<EmailOAuthOutcome> {
  const parsed = messageSchema.safeParse(input);
  if (!parsed.success) return {status:"permanent",provider};
  const message = parsed.data;
  if (provider === "gmail" && !message.fromEmail) return {status:"permanent",provider};
  const address = (value:string) => ({emailAddress:{address:value}});
  const body = provider === "gmail" ?
    {raw:Buffer.from(buildGmailMime(message),"utf8").toString("base64url")} :
    {message:{subject:cleaned(message.subject),body:{contentType:message.html?"HTML":"Text",content:message.html||message.text},
      toRecipients:[address(message.recipient)],...(message.replyTo?{replyTo:[address(message.replyTo)]}:{}),
      ...(message.fromEmail?{from:address(message.fromEmail)}:{})},saveToSentItems:true};
  let res: Response;
  try {
    res = await fetcher(provider === "gmail" ? gmailSendUrl : graphSendUrl, {
      method:"POST",redirect:"error",signal:AbortSignal.timeout(7500),body:JSON.stringify(body),
      headers:{"authorization":"Bearer "+accessToken,"content-type":"application/json","accept":"application/json"}
    });
  } catch { return {status:"unknown",provider}; }
  if (provider === "outlook" && res.status === 202) return {status:"accepted",provider};
  if (provider === "gmail" && res.ok) {
    const data: unknown = await res.json().catch(()=>null);
    const id = data && typeof data === "object" && "id" in data && typeof data.id === "string" &&
      /^[a-zA-Z0-9_-]{1,180}$/.test(data.id) ? data.id : undefined;
    return id ? {status:"accepted",provider,messageId:id} : {status:"unknown",provider};
  }
  await res.body?.cancel().catch(()=>{});
  if (res.status === 429) return {status:"temporary",provider};
  if (res.status >= 500 || res.status === 408 || res.ok) return {status:"unknown",provider};
  return {status:"permanent",provider};
}

export async function sendOAuthEmail(provider: EmailOAuthProvider, message: EmailOAuthMessage, expectedRevision?: string): Promise<EmailOAuthOutcome> {
  const config = emailOAuthConfig(provider);
  if (!config) return {status:"disabled",provider};
  let credential: Credential | undefined;
  try { credential = await getCredential(config,expectedRevision); }
  catch (e) { return {status:e instanceof OAuthProblem && e.reason === "scope" ? "permanent" : "temporary",provider}; }
  if (!credential) return {status:"disabled",provider};
  return sendEmailOAuthApi(provider,credential.accessToken,message);
}
