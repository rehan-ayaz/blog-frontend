import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../config/env.js";
import { pool, query } from "../db/pool.js";
import { refreshPublicContent } from "../utils/revalidate.js";
import { authenticate } from "../plugins/auth.js";
import { canSaveNewPassword, passwordStrength } from "../password-policy.js";
import { collectSecurityDevice, prepareSecurityDevice, securityDeviceCookie } from "../utils/security-device.js";
import { recaptchaTokenInput, type Recaptcha } from "../google/recaptcha.js";
import {
  hashPasswordAsync,
  passwordHashNeedsUpgrade,
  sha256Hex,
  signAccessToken,
  signRefreshToken,
  verifyPasswordAsync,
  verifyRefreshToken
} from "../utils/crypto.js";

const LoginSchema = z.object({
  email: z.string().email().max(254).optional(),
  identifier: z.string().trim().min(3).max(254).refine(value => z.string().email().safeParse(value).success || /^[a-z0-9][a-z0-9._-]{2,63}$/i.test(value)).optional(),
  password: z.string().min(6).max(128), captchaToken: recaptchaTokenInput, rememberMe: z.boolean().default(true)
}).strict().refine(value => (value.email === undefined) !== (value.identifier === undefined));

const RegisterSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email().max(254),
  password: z.string().min(8).max(128), allowMediumPassword: z.boolean().default(false), captchaToken: recaptchaTokenInput
}).strict();

const EmptyAuthBody = z.object({}).strict().optional();

function securityContext(req: FastifyRequest, status:"success"|"failed", riskReason?:string) {
  const device = collectSecurityDevice(req);
  return {
    ipAddress: device.ipAddress || "",
    json: JSON.stringify({ ...device.context, status, ...(riskReason ? { riskReason } : {}) })
  };
}

async function auditFailedSignIn(req: FastifyRequest, userId:number|null, riskReason:string, preparedContext?:ReturnType<typeof securityContext>) {
  try {
    const context=preparedContext ?? securityContext(req,"failed",riskReason);
    await query(
      "INSERT INTO audit_logs (user_id, action, entity_type, entity_id, ip_address, security_context) VALUES ($1,'auth.login_failed','user',COALESCE($1::int::text,''),$2,$3::jsonb)",
      [userId, context.ipAddress, context.json]
    );
  } catch {
    req.log.warn("Could not record a failed sign-in event");
  }
}

function setAuthCookies(
  reply: import("fastify").FastifyReply,
  accessToken: string,
  refreshToken: string,
  rememberMe = true
): void {
  const isProd = env.NODE_ENV === "production";
  reply.header("Cache-Control", "private, no-store");
  reply.setCookie("cf_access_token", accessToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    ...(rememberMe ? { maxAge: 15 * 60 } : {})
  });
  reply.setCookie("cf_refresh_token", refreshToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/api/auth",
    ...(rememberMe ? { maxAge: 7 * 24 * 60 * 60 } : {})
  });
  // Signed shell-only hint is tied to a live refresh record. It grants no API access.
  reply.setCookie("cf_admin_session", "v1:" + sha256Hex(refreshToken), { signed:true, httpOnly:true, secure:isProd, sameSite:"lax", path:"/admin", ...(rememberMe ? { maxAge:7*24*60*60 } : {}) });
  reply.setCookie("cf_remember", rememberMe ? "1" : "0", { httpOnly:true, secure:isProd, sameSite:"lax", signed:true, path:"/api/auth", ...(rememberMe ? { maxAge:7*24*60*60 } : {}) });
}

export async function authRoutes(
  app: FastifyInstance,
  { recaptcha, refreshQuery = query }: { recaptcha: Recaptcha; refreshQuery?: typeof query }
): Promise<void> {
  app.addHook("onRequest", async (_req, reply) => { reply.header("Cache-Control", "private, no-store"); });
  app.post(
    "/api/auth/login",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const parsed = LoginSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid credentials format", details: parsed.error.flatten() });
      }

      const { email, identifier, password } = parsed.data;
      const login = (identifier ?? email!).toLowerCase();
      if (!await recaptcha.allow(reply, "login", parsed.data.captchaToken)) {
        await auditFailedSignIn(req,null,"captcha_denied");
        return;
      }
      const res = await query<{
        id: number;
        name: string;
        email: string;
        password_hash: string;
        role: string;
        status: string;
        avatar_url: string;
      }>("SELECT id, name, email, password_hash, role, status, avatar_url FROM users WHERE " + (login.includes("@") ? "email" : "username") + " = $1 LIMIT 1", [
        login
      ]);

      const user = res.rows[0];
      const passwordValid = await verifyPasswordAsync(password, user?.password_hash);
      if (!user || !passwordValid) {
        await auditFailedSignIn(req,user?.id ?? null,"invalid_credentials");
        return reply.code(401).send({ error: "Invalid email or password" });
      }
      if (user.status !== "active") {
        await auditFailedSignIn(req,user.id,"inactive_account");
        return reply.code(403).send({ error: "Account is inactive" });
      }
      // Stage a browser identifier only after credentials are correct. It is
      // sent to the browser only once the session and audit commit successfully.
      const staleContext=securityContext(req,"failed","account_state_changed");
      prepareSecurityDevice(req);
      const loginContext=securityContext(req,"success");

      // Keep legacy passwords valid. Upgrade only after correct authentication and
      // atomically issue the session against the exact verified account state.
      // A concurrent password/role/status change must not create a stale session.
      const upgradedHash = passwordHashNeedsUpgrade(user.password_hash) ? await hashPasswordAsync(password) : undefined;
      const jti = crypto.randomUUID();
      const accessToken = await signAccessToken({
        sub: String(user.id),
        email: user.email,
        role: user.role,
        name: user.name
      });
      const refreshToken = await signRefreshToken(user.id, jti);
      const params = [user.id, sha256Hex(refreshToken), user.password_hash, user.role];
      const eligibleSql = upgradedHash
        ? "UPDATE users SET password_hash=$5 WHERE id=$1 AND password_hash=$3 AND role=$4 AND status='active' RETURNING id"
        : "SELECT id FROM users WHERE id=$1 AND password_hash=$3 AND role=$4 AND status='active' AND $5::text IS NULL FOR UPDATE";
      const issued = await query<{ user_id: number }>(
        "WITH eligible AS (" + eligibleSql + "), issued AS (" +
        "INSERT INTO refresh_tokens (user_id, token_hash, expires_at) " +
        "SELECT id, $2, NOW() + INTERVAL '7 days' FROM eligible RETURNING id, user_id), logged AS (" +
        "INSERT INTO audit_logs (user_id, action, entity_type, entity_id, ip_address, details, security_context) " +
        "SELECT user_id, 'auth.login', 'user', user_id::text, $6, jsonb_build_object('password_hash_upgraded', $7::boolean), " +
        "$8::jsonb || jsonb_build_object('sessionId', id) FROM issued RETURNING user_id), new_device AS (" +
        "INSERT INTO audit_logs (user_id, action, entity_type, entity_id, ip_address, security_context) " +
        "SELECT i.user_id, 'auth.new_device', 'user', i.user_id::text, $6, " +
        "$8::jsonb || jsonb_build_object('sessionId', i.id, 'riskReason','new_browser_id') FROM issued i " +
        "WHERE NULLIF($8::jsonb->>'deviceId','') IS NOT NULL AND EXISTS (" +
        "SELECT 1 FROM audit_logs a WHERE a.user_id=i.user_id AND a.action IN ('auth.login','auth.register') " +
        "AND a.created_at >= CURRENT_TIMESTAMP - INTERVAL '90 days' AND NULLIF(a.security_context->>'deviceId','') IS NOT NULL) " +
        "AND NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.user_id=i.user_id AND a.action IN ('auth.login','auth.register') " +
        "AND a.created_at >= CURRENT_TIMESTAMP - INTERVAL '90 days' AND (a.security_context->>'deviceId')=($8::jsonb->>'deviceId')) RETURNING id" +
        ") SELECT user_id FROM logged",
        [...params, upgradedHash ?? null, loginContext.ipAddress, !!upgradedHash, loginContext.json]
      );
      if (issued.rows.length !== 1) {
        await auditFailedSignIn(req,user.id,"account_state_changed",staleContext);
        return reply.code(401).send({ error: "Please sign in again." });
      }

      securityDeviceCookie(req,reply);
      setAuthCookies(reply, accessToken, refreshToken, parsed.data.rememberMe);
      return reply.send({
        user: { id: user.id, name: user.name, email: user.email, role: user.role, avatar_url: user.avatar_url }
      });
    }
  );

  app.post(
    "/api/auth/register",
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (req, reply) => {
      if (env.ALLOW_PUBLIC_SIGNUP === "false" || (env.NODE_ENV === "production" && env.ALLOW_PUBLIC_SIGNUP !== "true")) {
        return reply.code(403).send({ error: "Ask a site administrator to create your account." });
      }
      const parsed = RegisterSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid registration input", details: parsed.error.flatten() });
      }

      const { name, email, password, allowMediumPassword } = parsed.data;
      if (!canSaveNewPassword(password, allowMediumPassword)) return reply.code(400).send({error:passwordStrength(password)==="Medium"?"Explicitly allow a Medium password before registering.":"Choose a stronger password."});
      if (!await recaptcha.allow(reply, "signup", parsed.data.captchaToken)) return;
      const existing = await query("SELECT id FROM users WHERE email = $1", [email.toLowerCase()]);
      if ((existing.rowCount ?? 0) > 0) {
        return reply.code(409).send({ error: "Email already registered" });
      }

      const passwordHash = await hashPasswordAsync(password);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const inserted = await client.query<{ id: number; name: string; email: string; role: string; avatar_url: string }>(
          "INSERT INTO users (name, email, password_hash, role, status, avatar_url) " +
          "VALUES ($1, $2, $3, 'author', 'active', '') ON CONFLICT (email) DO NOTHING " +
          "RETURNING id, name, email, role, avatar_url",
          [name, email.toLowerCase(), passwordHash]
        );
        const user = inserted.rows[0];
        if (!user) {
          await client.query("ROLLBACK");
          return reply.code(409).send({ error: "Email already registered" });
        }
        const accessToken = await signAccessToken({
          sub: String(user.id), email: user.email, role: user.role, name: user.name
        });
        const refreshToken = await signRefreshToken(user.id, crypto.randomUUID());
        prepareSecurityDevice(req);
        const registerContext=securityContext(req,"success");
        const session=await client.query<{id:number}>(
          "INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1,$2,NOW() + INTERVAL '7 days') RETURNING id",
          [user.id, sha256Hex(refreshToken)]
        );
        await client.query(
          "INSERT INTO audit_logs (user_id, action, entity_type, entity_id, ip_address, security_context) VALUES ($1, 'auth.register', 'user', $2, $3, $4::jsonb || jsonb_build_object('sessionId', $5::int))",
          [user.id, String(user.id), registerContext.ipAddress, registerContext.json, session.rows[0]!.id]
        );
        await client.query("COMMIT");
        securityDeviceCookie(req,reply);
        setAuthCookies(reply, accessToken, refreshToken);
        return reply.code(201).send({ user });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }
  );

  app.post("/api/auth/refresh", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    if (!EmptyAuthBody.safeParse(req.body).success) return reply.code(400).send({ error: "Invalid refresh request" });
    const token = req.cookies.cf_refresh_token;
    if (!token) return reply.code(401).send({ error: "Missing refresh token" });

    let userId: number;
    try {
      const payload = await verifyRefreshToken(token);
      if (!/^\d+$/.test(payload.sub) || Number(payload.sub) < 1 || Number(payload.sub) > 2147483647) throw new Error("Invalid subject");
      userId = Number(payload.sub);
    } catch {
      return reply.code(401).send({ error: "Invalid refresh token" });
    }

    // Lock the account first, then atomically consume and replace the refresh token.
    // A failed insert rolls back consumption; concurrent refreshes have one winner.
    const newRefresh = await signRefreshToken(userId, crypto.randomUUID());
    const rotated = await refreshQuery<{ id:number; name:string; email:string; role:string }>(
      "WITH eligible AS MATERIALIZED (" +
      "SELECT id, name, email, role FROM users WHERE id=$2 AND status='active' FOR UPDATE" +
      "), consumed AS (" +
      "UPDATE refresh_tokens t SET revoked_at=NOW() FROM eligible u " +
      "WHERE t.user_id=u.id AND t.token_hash=$1 AND t.revoked_at IS NULL AND t.expires_at > NOW() RETURNING t.user_id" +
      "), replacement AS (" +
      "INSERT INTO refresh_tokens (user_id, token_hash, expires_at) " +
      "SELECT user_id, $3, NOW() + INTERVAL '7 days' FROM consumed RETURNING user_id" +
      ") SELECT u.id, u.name, u.email, u.role FROM eligible u JOIN replacement r ON r.user_id=u.id",
      [sha256Hex(token), userId, sha256Hex(newRefresh)]
    );
    const user = rotated.rows[0];
    if (!user) {
      // A signed but consumed/expired/revoked token cannot rotate again. Record
      // only a matching non-secret session row ID (if known), never token/JWT
      // contents. A rejection may be an ordinary concurrency race, not an attack.
      try {
        const rejectedContext=securityContext(req,"failed","signed_refresh_rejected");
        await refreshQuery(
          "WITH known AS (SELECT id,user_id FROM refresh_tokens WHERE token_hash=$1 AND user_id=$2 LIMIT 1) " +
          "INSERT INTO audit_logs (user_id, action, entity_type, entity_id, ip_address, security_context) " +
          "SELECT k.user_id,'auth.refresh_rejected','session',COALESCE(k.id::text,''),$3, " +
          "$4::jsonb || CASE WHEN k.id IS NOT NULL THEN jsonb_build_object('sessionId', k.id) ELSE '{}'::jsonb END " +
          "FROM (SELECT 1) AS base LEFT JOIN known k ON TRUE",
          [sha256Hex(token), userId, rejectedContext.ipAddress, rejectedContext.json]
        );
      } catch {
        req.log.warn("Could not record rejected refresh event");
      }
      return reply.code(401).send({ error: "Refresh token revoked or expired" });
    }
    const accessToken = await signAccessToken({ sub:String(user.id), email:user.email, role:user.role, name:user.name });
    const preference = req.cookies.cf_remember ? req.unsignCookie(req.cookies.cf_remember) : undefined;
    setAuthCookies(reply, accessToken, newRefresh, !(preference?.valid && preference.value === "0"));
    return reply.send({ ok: true });
  });

  app.post("/api/auth/logout", async (req, reply) => {
    if (!EmptyAuthBody.safeParse(req.body).success) return reply.code(400).send({ error: "Invalid logout request" });
    const token = req.cookies.cf_refresh_token;
    if (token) {
      const logoutContext=securityContext(req,"success");
      await query(
        "WITH revoked AS (UPDATE refresh_tokens SET revoked_at=NOW() WHERE token_hash=$1 AND revoked_at IS NULL RETURNING id,user_id) " +
        "INSERT INTO audit_logs (user_id, action, entity_type, entity_id, ip_address, security_context) " +
        "SELECT user_id, 'auth.logout', 'session', id::text, $2, $3::jsonb || jsonb_build_object('sessionId',id) FROM revoked",
        [sha256Hex(token), logoutContext.ipAddress, logoutContext.json]
      );
    }
    const options = { httpOnly:true, secure:env.NODE_ENV==="production", sameSite:"lax" as const };
    reply.clearCookie("cf_access_token", { ...options, path: "/" });
    reply.clearCookie("cf_refresh_token", { ...options, path: "/api/auth" });
    reply.clearCookie("cf_remember", { ...options, path: "/api/auth" });
    reply.clearCookie("cf_admin_session", { ...options, path:"/admin" });
    return reply.send({ ok: true });
  });

  // SSR validates the shell without rotating cookies or granting API permissions.
  app.get("/api/auth/dashboard-session", async (req, reply) => {
    const raw = req.cookies.cf_admin_session;
    if (raw) {
      const hint = req.unsignCookie(raw);
      if (hint.valid && hint.value && /^v1:[a-f0-9]{64}$/.test(hint.value)) {
        const active = await query(
          "SELECT 1 FROM refresh_tokens t JOIN users u ON u.id=t.user_id WHERE t.token_hash=$1 AND t.revoked_at IS NULL AND t.expires_at>NOW() AND u.status='active' LIMIT 1",
          [hint.value.slice(3)]
        );
        if (active.rows.length) return reply.code(204).send();
        return reply.code(401).send({ error: "Invalid session" });
      }
    }
    // Existing signed-in clients can transition using a valid access token.
    await authenticate(req, reply);
    if (!reply.sent) return reply.code(204).send();
  });

  app.get("/api/auth/me", { preHandler: [authenticate] }, async (req, reply) => {
    const { rows } = await query("SELECT id, name, email, role, avatar_url, bio FROM users WHERE id = $1 AND status = 'active'", [req.authUser?.sub]);
    if (!rows[0]) return reply.code(401).send({ error: "User inactive" });
    return reply.header("Cache-Control", "private, no-store")
      .send({ user: { ...rows[0], sub: String(rows[0].id) } });
  });

  app.patch("/api/auth/me", { preHandler: [authenticate] }, async (req, reply) => {
    const parsed = z.object({ name: z.string().trim().min(2).max(120), bio: z.string().trim().max(1000) }).strict().safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "Enter a valid name and bio." });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const res = await client.query(
        "UPDATE users SET name=$1, bio=$2, updated_at=NOW() WHERE id=$3 AND status='active' RETURNING id,name,email,role,avatar_url,bio",
        [parsed.data.name, parsed.data.bio, req.authUser?.sub]
      );
      if (!res.rows[0]) { await client.query("ROLLBACK"); return reply.code(401).send({ error: "User inactive" }); }
      await client.query("INSERT INTO audit_logs (user_id,action,entity_type,entity_id,ip_address) VALUES ($1,'user.profile_updated','user',$2,$3)", [res.rows[0].id, String(res.rows[0].id), req.ip]);
      await client.query("COMMIT");
      await refreshPublicContent();
      return reply.header("Cache-Control", "private, no-store").send({ user: { ...res.rows[0], sub: String(res.rows[0].id) } });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  });
}
