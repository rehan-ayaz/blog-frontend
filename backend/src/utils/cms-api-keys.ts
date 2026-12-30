import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { query } from "../db/pool.js";
import { env } from "../config/env.js";
import { postFieldPermissions } from "./cms-post-fields.js";

export const actionPermissions = [
  "posts:read","posts:create","posts:update","posts:publish","posts:delete",
  "posts:update-live","posts:workflow","authors:read",
  "categories:read","categories:manage","tags:read","tags:manage","media:read","media:upload"
] as const;
export const permissions = [...actionPermissions, ...postFieldPermissions] as const;
export const permission = z.enum(permissions);
export type Permission = z.infer<typeof permission>;
export const perMinute = 60;
export const keyConfig = z.object({
  name:z.string().trim().min(1).max(100),
  description:z.string().trim().max(500).default(""),
  permissions:z.array(permission).min(1).max(permissions.length).refine(a=>new Set(a).size===a.length),
  expiresAt:z.iso.datetime({offset:true}).nullable().optional()
}).strict().refine(({permissions: grants}) => {
  const has = (grant: Permission) => grants.includes(grant);
  return actionPermissions.some(has) &&
    (!grants.some(grant => grant.startsWith("posts:fields:read:")) || has("posts:read")) &&
    (!grants.some(grant => grant.startsWith("posts:fields:write:")) || has("posts:create") || has("posts:update")) &&
    (!has("posts:update-live") || has("posts:update"));
}, {message: "Choose the corresponding post action for each selected field.", path: ["permissions"]});

export function hashText(input: string) {return createHash("sha256").update(input).digest("hex");}
export function newSecret(id: string = randomUUID()) {
  const secret = "cfk1_" + id + "_" + randomBytes(32).toString("base64url");
  return { id, secret, hash: hashText(secret) };
}
const bearerPattern = /^Bearer (cfk1_([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})_[A-Za-z0-9_-]{43})$/;
const fakeHash = hashText("missing CMS API key");

export function cmsApiIsHttps(req: FastifyRequest) {
  return env.NODE_ENV !== "production" || req.protocol === "https";
}
export function apiBaseUrl() {return new URL("/api/v1/", env.NEXT_PUBLIC_SITE_URL).href;}

type StoredKey = {id:string; secret_hash:string; permissions:Permission[]; user_id:number; name:string; email:string; role:string; usable:boolean};
export async function checkKey(input: string | undefined) {
  const token = bearerPattern.exec(input ?? "");
  if (!token) return;
  const key = (await query<StoredKey>(
    "SELECT k.id,k.secret_hash,k.permissions,u.id AS user_id,u.name,u.email,u.role," +
    "(k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > now()) AND u.status='active' AND u.role = 'admin') AS usable " +
    "FROM cms_api_keys k LEFT JOIN users u ON u.id=k.created_by WHERE k.id=$1",[token[2]]
  )).rows[0];
  const matches = timingSafeEqual(Buffer.from(hashText(token[1]!)),Buffer.from(key?.secret_hash ?? fakeHash));
  return matches && key?.usable ? key : undefined;
}
export async function chargeKey(id:string, hash:string, grants:Permission[]) {
  const result = await query(
    "UPDATE cms_api_keys k SET rate_count=CASE WHEN k.rate_window=date_trunc('minute',now()) THEN k.rate_count+1 ELSE 1 END,"+
    "rate_window=date_trunc('minute',now()),last_used_at=now() FROM users u "+
    "WHERE k.id=$1 AND k.secret_hash=$2 AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at>now()) "+
    "AND u.id=k.created_by AND u.status='active' AND u.role = 'admin' "+
    "AND (k.rate_window IS DISTINCT FROM date_trunc('minute',now()) OR k.rate_count<$3) AND k.permissions=$4::text[] RETURNING k.id",[id,hash,perMinute,grants]
  );
  return !!result.rowCount;
}

export const publicKeyFields = "id,name,description,permissions,created_at,expires_at,revoked_at,last_used_at,"+
  "CASE WHEN revoked_at IS NOT NULL THEN 'revoked' WHEN expires_at<=now() THEN 'expired' ELSE 'active' END AS status";

export async function cmsApiAudit(keyId:string, action:string, userId:number | null, details:object = {}) {
  await query(
    "INSERT INTO audit_logs (user_id,action,entity_type,entity_id,details) VALUES ($1,$2,'cms_api_key',$3,$4::jsonb)",
    [userId,action,keyId,JSON.stringify(details)]
  );
}
