import type rateLimit from "@fastify/rate-limit";
import type { Redis } from "ioredis";

type Store = rateLimit.FastifyRateLimitStore;
type Options = {
  cache?: number;
  continueExceeding?: boolean;
  exponentialBackoff?: boolean;
  routeInfo?: { method?: string | string[]; url?: string };
};
type Count = { current: number; ttl: number; shared: boolean };
type Fallback = { current: number; expiresAt: number };

export type RateLimitSource = {
  getRedisClient(): Redis | null;
  waitForRedisReady?(): Promise<Redis | null>;
  reportFailure(operation: string, error: unknown): void;
};

/** A credential-check request must not bypass its distributed limit in production. */
export class SharedRateLimitUnavailable extends Error {
  constructor() { super("Shared rate limiter unavailable"); }
}

const incrementScript = `
  local timeWindow = tonumber(ARGV[1])
  local maximum = tonumber(ARGV[2])
  local increment = tonumber(ARGV[5])
  local current = redis.call("INCRBY", KEYS[1], increment)
  local ttl = redis.call("PTTL", KEYS[1])
  if ARGV[3] == "1" and current > maximum then
    ttl = timeWindow
    redis.call("PEXPIRE", KEYS[1], ttl)
  elseif ARGV[4] == "1" and current > maximum then
    ttl = math.min(timeWindow * (2 ^ (current - maximum - 1)), (2 ^ 53) - 1)
    redis.call("PEXPIRE", KEYS[1], ttl)
  elseif ttl < 0 then
    ttl = tonumber(ARGV[6])
    redis.call("PEXPIRE", KEYS[1], ttl)
  end
  return {current, ttl}
`;

/** Pick the store on each request so Fastify recovers without a process restart. */
export function makeRateLimitStore(source: RateLimitSource, namespace = "fastify-rate-limit-", requireRedis = false):
  new(options: Options) => Store & { consume(key: string, timeWindow: number, max: number): Promise<Count> } {
  return class ResilientStore implements Store {
    private readonly fallback = new Map<string, Fallback>();

    constructor(private readonly options: Options, private readonly prefix = namespace) {}

    child(routeOptions: Parameters<Store["child"]>[0]): Store {
      const options = routeOptions as Options;
      const route = options.routeInfo;
      return new ResilientStore(options, `${this.prefix}${route?.method ?? ""}${route?.url ?? ""}-`);
    }

    incr(key: string, callback: Parameters<Store["incr"]>[1], timeWindow = 60_000, max = 120): void {
      void this.consume(key, timeWindow, max).then(
        (result) => callback(null, result),
        (error: Error) => callback(error)
      );
    }

    async consume(key: string, timeWindow: number, max: number): Promise<Count> {
      let redis = source.getRedisClient();
      if (!redis && requireRedis && source.waitForRedisReady) {
        try { redis = await source.waitForRedisReady(); }
        catch (error) { source.reportFailure("rate_limit_ready_wait", error); throw new SharedRateLimitUnavailable(); }
      }
      if (redis) {
        const now = Date.now();
        const entry = this.fallback.get(key);
        const carry = entry && entry.expiresAt > now ? entry : undefined;
        this.fallback.delete(key);
        try {
          const result = await redis.eval(incrementScript, 1, this.prefix + key,
            timeWindow, max, this.options.continueExceeding ? "1" : "0",
            this.options.exponentialBackoff ? "1" : "0",
            (carry?.current ?? 0) + 1, carry ? carry.expiresAt - now : timeWindow);
          if (!Array.isArray(result) || typeof result[0] !== "number" || typeof result[1] !== "number") {
            throw new Error("Invalid Redis rate-limit response");
          }
          return { current: result[0], ttl: result[1], shared: true };
        } catch (error) {
          source.reportFailure("rate_limit", error);
          if (requireRedis) throw new SharedRateLimitUnavailable();
          return this.incrementFallback(key, timeWindow, max, carry);
        }
      }
      if (requireRedis) throw new SharedRateLimitUnavailable();
      return this.incrementFallback(key, timeWindow, max);
    }

    private incrementFallback(key: string, timeWindow: number, max: number, carry?: Fallback): Count {
      const now = Date.now();
      const found = this.fallback.get(key);
      const currentWindow = found && found.expiresAt > now ? found : undefined;
      const carriedWindow = carry && carry.expiresAt > now ? carry : undefined;
      const current = (currentWindow?.current ?? 0) + (carriedWindow?.current ?? 0) + 1;
      let expiresAt = currentWindow?.expiresAt ?? carriedWindow?.expiresAt ?? now + timeWindow;
      if (current > max && this.options.continueExceeding) {
        expiresAt = now + timeWindow;
      } else if (current > max && this.options.exponentialBackoff) {
        expiresAt = now + Math.min(timeWindow * 2 ** (current - max - 1), Number.MAX_SAFE_INTEGER - now);
      }
      this.fallback.delete(key);
      this.fallback.set(key, { current, expiresAt });
      if (this.fallback.size > (this.options.cache ?? 5000)) {
        const oldest = this.fallback.keys().next().value;
        if (oldest !== undefined) this.fallback.delete(oldest);
      }
      return { current, ttl: expiresAt - now, shared: false };
    }
  };
}
