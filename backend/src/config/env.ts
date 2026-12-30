import dotenv from "dotenv";
import { createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";
import { z } from "zod";

dotenv.config({ path: fileURLToPath(new URL("../../.env", import.meta.url)) });

const featureFlag = z.enum(["true", "false"]).default("false").transform((value) => value === "true");
const optionalValue = (value: unknown) => value === "" ? undefined : value;

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  NEXT_PUBLIC_SITE_URL: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default("redis://127.0.0.1:6379"),
  CORS_ORIGINS: z.string().default("http://localhost:3000,http://127.0.0.1:3000"),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  COOKIE_SECRET: z.string().min(16),
  ENCRYPTION_KEY: z.string().min(32),
  REVALIDATE_SECRET: z.string().min(16),
  ALLOW_PUBLIC_SIGNUP: z.preprocess(optionalValue, z.enum(["true", "false"]).optional()),
  TOKEN_ENCRYPTION_KEY: z.string().regex(/^[a-f0-9]{64}$/i),
  SESSION_SECRET: z.string().min(32),
  GOOGLE_CLIENT_ID: z.preprocess(optionalValue, z.string().regex(/^[\w-]+\.apps\.googleusercontent\.com$/).optional()),
  GOOGLE_CLIENT_SECRET: z.preprocess(optionalValue, z.string().regex(/^[\w-]{16,}$/).optional()),
  GOOGLE_REDIRECT_URI: z.preprocess(optionalValue, z.string().url().optional()),
  GOOGLE_SEARCH_CONSOLE_SITE_ORIGIN: z.preprocess(optionalValue, z.url({
    protocol: /^https$/,
    normalize: true
  }).refine((value) => {
    const url = new URL(value);
    return url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password;
  }, "Use the public HTTPS site origin").optional()),
  GOOGLE_SEARCH_CONSOLE_API_ENABLED: featureFlag,
  GA4_API_ENABLED: featureFlag,
  SCHEDULED_PUBLISHING_ENABLED: featureFlag,
  GOOGLE_ADSENSE_API_ENABLED: featureFlag,
  GOOGLE_AD_MANAGER_API_ENABLED: featureFlag,
  GOOGLE_RECAPTCHA_API_ENABLED: featureFlag,
  GOOGLE_RECAPTCHA_PROJECT_ID: z.preprocess(optionalValue, z.string().regex(/^(?:[a-z][a-z0-9-]{4,28}[a-z0-9]|[0-9]{6,20})$/).optional()),
  GOOGLE_RECAPTCHA_API_KEY: z.preprocess(optionalValue, z.string().regex(/^[\w-]{20,128}$/).optional())
}).superRefine((config, ctx) => {
  const add = (key: string) => ctx.addIssue({ code: "custom", path: [key], message: "Invalid or missing configuration" });
  if (!isSafeRedisUrl(config.REDIS_URL, config.NODE_ENV === "production")) add("REDIS_URL");
  if (config.TOKEN_ENCRYPTION_KEY.toLowerCase() === config.ENCRYPTION_KEY.toLowerCase()) add("TOKEN_ENCRYPTION_KEY");
  if ([config.ENCRYPTION_KEY, config.TOKEN_ENCRYPTION_KEY, config.JWT_ACCESS_SECRET, config.JWT_REFRESH_SECRET, config.COOKIE_SECRET].includes(config.SESSION_SECRET)) add("SESSION_SECRET");
  if (config.GOOGLE_SEARCH_CONSOLE_API_ENABLED || config.GA4_API_ENABLED || config.GOOGLE_ADSENSE_API_ENABLED || config.GOOGLE_AD_MANAGER_API_ENABLED) {
    if (!config.GOOGLE_CLIENT_ID) add("GOOGLE_CLIENT_ID");
    if (!config.GOOGLE_CLIENT_SECRET) add("GOOGLE_CLIENT_SECRET");
    if (!config.GOOGLE_REDIRECT_URI) add("GOOGLE_REDIRECT_URI");
  }
  if (config.GOOGLE_RECAPTCHA_API_ENABLED) {
    if (!config.GOOGLE_RECAPTCHA_PROJECT_ID) add("GOOGLE_RECAPTCHA_PROJECT_ID");
    if (!config.GOOGLE_RECAPTCHA_API_KEY) add("GOOGLE_RECAPTCHA_API_KEY");
  }
  if (config.GOOGLE_REDIRECT_URI) {
    const uri = URL.canParse(config.GOOGLE_REDIRECT_URI) ? new URL(config.GOOGLE_REDIRECT_URI) : null;
    const local = uri && config.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(uri.hostname);
    if (!uri || (uri.protocol !== "https:" && !(local && uri.protocol === "http:")) ||
      uri.pathname !== "/api/admin/google/oauth/callback" || uri.username || uri.password || uri.search || uri.hash) add("GOOGLE_REDIRECT_URI");
  }
});

/** Do not send production Redis credentials over an unencrypted remote connection. */
export function isSafeRedisUrl(value: string, production: boolean): boolean {
  try {
    const url = new URL(value);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return !!url.hostname && (url.protocol === "rediss:" || (url.protocol === "redis:" && (!production || loopback))) &&
      (!url.pathname || url.pathname === "/" || /^\/\d{1,4}$/.test(url.pathname)) &&
      !url.search && !url.hash;
  } catch { return false; }
}

function selectDatabaseEnvironment(values: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  // An explicit Neon cutover takes precedence without overwriting legacy hosted
  // connection settings. Use the platform trust store and strictly verified TLS.
  const neon = values.CONTENTFLOW_NEON_DATABASE_URL;
  if (neon !== undefined) {
    const url = URL.canParse(neon) ? new URL(neon) : undefined;
    if (!url || url.protocol !== "postgresql:" ||
        !/^ep-[a-z0-9-]+(?:-pooler)?\.[a-z0-9.-]+\.neon\.tech$/i.test(url.hostname) ||
        !url.username || !url.password || !/^\/[A-Za-z0-9_-]+$/.test(url.pathname) ||
        (url.port && url.port !== "5432") || url.hash ||
        url.searchParams.get("sslmode") !== "verify-full" ||
        [...url.searchParams.keys()].some(key=>!["sslmode","channel_binding"].includes(key))) {
      throw new Error("Invalid Neon hosted database configuration");
    }
    const encryption = values.CONTENTFLOW_NEON_ENCRYPTION_KEY;
    const tokenKey = values.CONTENTFLOW_NEON_TOKEN_ENCRYPTION_KEY;
    const epoch = values.CONTENTFLOW_NEON_SESSION_EPOCH;
    if (!encryption || encryption.length < 32 || !tokenKey || !/^[a-f0-9]{64}$/i.test(tokenKey) ||
        tokenKey.toLowerCase()===encryption.toLowerCase() || !epoch || epoch.length < 16) {
      throw new Error("Missing Neon data encryption or session cutover configuration");
    }
    // New data may assign old user IDs to different accounts. Invalidate old
    // tokens while keeping the original deployment secrets intact for rollback.
    const sessionKeys = {} as Record<string,string>;
    for(const key of ["JWT_ACCESS_SECRET","JWT_REFRESH_SECRET","COOKIE_SECRET","SESSION_SECRET"]) {
      const current = values[key];
      if(!current || current.length < 16)throw new Error("Missing base session configuration");
      sessionKeys[key]=createHmac("sha256",current).update("contentflow-neon:"+key+":"+epoch).digest("hex");
    }
    return {...values,...sessionKeys,DATABASE_URL:url.href,ENCRYPTION_KEY:encryption,TOKEN_ENCRYPTION_KEY:tokenKey};
  }
  if (values.CONTENTFLOW_USE_HOSTED_DATABASE !== "true") return values;
  const uri = values.CONTENTFLOW_HOSTED_DATABASE_URL;
  const url = uri && URL.canParse(uri) ? new URL(uri) : undefined;
  if (!url || !["postgres:", "postgresql:"].includes(url.protocol) ||
      !(url.hostname.endsWith(".supabase.com") || url.hostname.endsWith(".supabase.co")) ||
      !url.username || !url.password || url.pathname !== "/postgres" ||
      [...url.searchParams.keys()].some((key) => /^ssl/i.test(key)) ||
      !values.DATABASE_SSL_CA?.includes("-----BEGIN CERTIFICATE-----")) {
    throw new Error("Invalid hosted database configuration (URL or TLS certificate).");
  }
  return { ...values, DATABASE_URL: url.href };
}

export function parseEnvironment(values: NodeJS.ProcessEnv) {
  const result = EnvSchema.safeParse(selectDatabaseEnvironment(values));
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map(({ path }) => path.join(".")))];
    throw new Error(`Invalid backend configuration: ${fields.join(", ")}`);
  }
  return result.data;
}

export const env = parseEnvironment(process.env);
export const corsOriginList = env.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean);
