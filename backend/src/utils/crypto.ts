import crypto from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { env } from "../config/env.js";

const accessSecret = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
const refreshSecret = new TextEncoder().encode(env.JWT_REFRESH_SECRET);

// Fixed, versioned profiles prevent an attacker-controlled hash from selecting
// an arbitrarily expensive KDF. The legacy profile matches Node's prior defaults.
// V2 uses the OWASP scrypt-equivalent N=2^15, r=8, p=3 profile (~32 MiB per job).
const legacyScrypt = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const currentScrypt = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const currentPrefix = "scrypt-v2";
const saltPattern = /^[a-f0-9]{32}$/i;
const hashPattern = /^[a-f0-9]{128}$/i;

function parsePasswordHash(stored: string) {
  const parts = stored.split(":");
  const current = parts.length === 3 && parts[0] === currentPrefix;
  if (!current && parts.length !== 2) return undefined;
  const salt = parts[current ? 1 : 0];
  const hash = parts[current ? 2 : 1];
  if (!salt || !hash || !saltPattern.test(salt) || !hashPattern.test(hash)) return undefined;
  return { salt, hash: Buffer.from(hash, "hex"), current, options: current ? currentScrypt : legacyScrypt };
}

// Keep sync entry points for existing scripts and callers (e.g. seed/tests).
// HTTP request handlers use the bounded asynchronous KDF below.
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64, currentScrypt);
  return currentPrefix + ":" + salt + ":" + derived.toString("hex");
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parsed = parsePasswordHash(storedHash);
  if (!parsed) return false;
  const derived = crypto.scryptSync(password, parsed.salt, 64, parsed.options);
  return crypto.timingSafeEqual(parsed.hash, derived);
}

export function passwordHashNeedsUpgrade(storedHash: string): boolean {
  const parsed = parsePasswordHash(storedHash);
  return !!parsed && !parsed.current;
}

// Bound memory-intensive jobs in each process while keeping the event loop
// responsive. A short queue accommodates bursts without unbounded memory use.
let activeKdfJobs = 0;
const waitingKdfJobs: (() => void)[] = [];
async function derivePassword(password: string, salt: string, options: typeof currentScrypt): Promise<Buffer> {
  if (activeKdfJobs >= 2) {
    if (waitingKdfJobs.length >= 32) throw Object.assign(new Error("Authentication temporarily busy"), { statusCode: 503 });
    await new Promise<void>(resolve => waitingKdfJobs.push(resolve));
  } else {
    activeKdfJobs++;
  }
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      crypto.scrypt(password, salt, 64, options, (error, key) => error ? reject(error) : resolve(key));
    });
  } finally {
    const next = waitingKdfJobs.shift();
    if (next) next();
    else activeKdfJobs--;
  }
}

export async function hashPasswordAsync(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await derivePassword(password, salt, currentScrypt);
  return currentPrefix + ":" + salt + ":" + derived.toString("hex");
}

// Equalize unknown-account/bad stored-hash verification cost without storing or
// generating a real credential. This dummy digest cannot authenticate a user.
const dummySalt = "0".repeat(32);
const dummyHash = Buffer.alloc(64);
export async function verifyPasswordAsync(password: string, storedHash?: string): Promise<boolean> {
  const parsed = storedHash ? parsePasswordHash(storedHash) : undefined;
  const derived = await derivePassword(password, parsed?.salt ?? dummySalt, parsed?.options ?? currentScrypt);
  const matches = crypto.timingSafeEqual(parsed?.hash ?? dummyHash, derived) && !!parsed;
  if (parsed && !parsed.current && !matches) {
    await derivePassword(password, dummySalt, currentScrypt);
  }
  return matches;
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function getEncryptionKey(): Buffer {
  return crypto.createHash("sha256").update(env.ENCRYPTION_KEY).digest();
}

export function encryptSecret(plainText: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptSecret(cipherText: string): string {
  const [ivHex, tagHex, dataHex] = cipherText.split(":");
  if (!ivHex || !tagHex || !dataHex) throw new Error("Invalid encrypted payload");
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getEncryptionKey(),
    Buffer.from(ivHex, "hex")
  );
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, "hex")),
    decipher.final()
  ]);
  return decrypted.toString("utf8");
}

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: string;
  name: string;
}

export async function signAccessToken(payload: AccessTokenPayload): Promise<string> {
  return new SignJWT({ email: payload.email, role: payload.role, name: payload.name })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.sub)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(accessSecret);
}

export async function verifyAccessToken(token: string): Promise<AccessTokenPayload> {
  const { payload } = await jwtVerify(token, accessSecret, { algorithms: ["HS256"], requiredClaims: ["exp", "iat", "sub"] });
  if (typeof payload.email !== "string" || typeof payload.role !== "string" || typeof payload.name !== "string") throw new Error("Invalid access token claims");
  return {
    sub: String(payload.sub ?? ""),
    email: String(payload.email ?? ""),
    role: String(payload.role ?? "editor"),
    name: String(payload.name ?? "")
  };
}

export async function signRefreshToken(userId: number, jti: string): Promise<string> {
  return new SignJWT({ jti })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(userId))
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(refreshSecret);
}

export async function verifyRefreshToken(token: string): Promise<{ sub: string; jti: string }> {
  const { payload } = await jwtVerify(token, refreshSecret, { algorithms: ["HS256"], requiredClaims: ["exp", "iat", "sub", "jti"] });
  if (typeof payload.jti !== "string" || !payload.jti) throw new Error("Invalid refresh token claims");
  return { sub: String(payload.sub ?? ""), jti: String(payload.jti ?? "") };
}
