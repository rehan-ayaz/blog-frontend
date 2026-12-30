import { env } from "../config/env.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { authenticate, requireRole } from "../plugins/auth.js";
import {
  completeEmailOAuthCallback, disconnectEmailOAuth, emailOAuthCallbackPath, emailOAuthConfig, getOAuthConnection,
  isEmailOAuthProvider, oauthOpaque, startEmailOAuth, type EmailOAuthProvider
} from "../utils/email-oauth.js";

const route = "/api/admin/settings/smtp/oauth/:provider";
const browserCookie = (p:EmailOAuthProvider) => "cf_mail_oauth_" + p;
const providerFrom = (req:FastifyRequest) => {
  const p = (req.params as {provider?:string}).provider;
  return isEmailOAuthProvider(p) ? p : undefined;
};
const missing = (reply:FastifyReply) => reply.code(404).send({error:"Email provider not found."});
const unavailable = (reply:FastifyReply) => reply.code(503).send({error:"Email account connection is temporarily unavailable."});
const cookieSession = (req:FastifyRequest) => Boolean(req.cookies.cf_access_token && req.authUser);
const privateResponse = (reply:FastifyReply) => reply.header("Cache-Control","private, no-store").header("Referrer-Policy","no-referrer");

export async function emailOAuthRoutes(app:FastifyInstance) {
  const access = {preHandler:[authenticate,requireRole(["admin"])]};
  const limited = {...access,config:{rateLimit:{max:6,timeWindow:"1 minute"}}};
  app.get(route + "/status",access,async (req,reply) => {
    privateResponse(reply);
    const p = providerFrom(req);
    if (!p) return missing(reply);
    try {
      const {available,connected} = await getOAuthConnection(p);
      return reply.send({available,connected});
    } catch { return unavailable(reply); }
  });
  app.post(route + "/start",limited,async (req,reply) => {
    privateResponse(reply);
    const p = providerFrom(req);
    if (!p) return missing(reply);
    const config = emailOAuthConfig(p);
    if (!config) return unavailable(reply);
    if (!cookieSession(req) || req.headers.origin !== config.siteOrigin)
      return reply.code(403).send({error:"Open this page on the configured admin site."});
    try {
      const { authorizationUrl,browser } = await startEmailOAuth(config,req.authUser!.sub,req.cookies.cf_access_token!);
      reply.setCookie(browserCookie(p),browser,{path:emailOAuthCallbackPath(p),httpOnly:true,secure:config.siteOrigin.startsWith("https:"),sameSite:"lax",maxAge:480});
      return reply.send({authorizationUrl});
    } catch { return unavailable(reply); }
  });
  app.get(route + "/callback",limited,async (req,reply) => {
    privateResponse(reply);
    const p = providerFrom(req);
    if (!p) return missing(reply);
    const config = emailOAuthConfig(p);
    if (!config) return unavailable(reply);
    const back = (result:"failed"|"connected"|"declined") => reply.redirect(config.siteOrigin + "/admin/setting/smtp/" + p + "?oauth=" + result,303);
    if (!cookieSession(req)) return back("failed");
    const q = req.query as {state?:unknown;code?:unknown;error?:unknown};
    const browser = req.cookies[browserCookie(p)];
    if (typeof q.state !== "string" || !oauthOpaque.test(q.state) || !browser) return back("failed");
    try {
      const result = await completeEmailOAuthCallback(config,req.authUser!.sub,q.state,browser,req.cookies.cf_access_token!,q);
      if (result === "invalid_state") return back("failed");
      reply.clearCookie(browserCookie(p),{path:emailOAuthCallbackPath(p),httpOnly:true,secure:config.siteOrigin.startsWith("https:"),sameSite:"lax"});
      return back(result);
    } catch { return back("failed"); }
  });
  app.post(route + "/disconnect",limited,async (req,reply) => {
    privateResponse(reply);
    const p = providerFrom(req);
    if (!p) return missing(reply);
    if (!cookieSession(req) || req.headers.origin !== new URL(env.NEXT_PUBLIC_SITE_URL).origin)
      return reply.code(403).send({error:"Open this page on the configured admin site."});
    try { await disconnectEmailOAuth(p); return reply.send({connected:false}); }
    catch { return unavailable(reply); }
  });
}
