import { Redis } from "ioredis";
import { env } from "../config/env.js";

const versionKey = "cf:site:version";
const responseCacheKey = /^cf:v\d+(?::pub\d+)?(?::list\d+:posts:list-v2:\[|:post-schema-1:\d+:|:(?:categories|code_manager:active|menus:locations)$)/u;
// All response keys include this generation and have TTLs. Rotate atomically and
// let the old generation expire rather than scanning/deleting shared Redis keys.
const syncVersionScript = `
  local current = tonumber(redis.call("GET", KEYS[1]))
  if ARGV[2] == "1" then
    current = math.max((current or 0) + 1, tonumber(ARGV[1]))
    redis.call("SET", KEYS[1], string.format("%.0f", current))
  elseif not current then
    current = tonumber(ARGV[1])
    redis.call("SET", KEYS[1], ARGV[1])
  end
  return current
`;

const syncPostVersionScript = `
  local lists = tonumber(redis.call("HGET", KEYS[1], "lists")) or 0
  local revision = math.max(lists + 1, tonumber(ARGV[2]))
  local value = string.format("%.0f", revision)
  redis.call("HSET", KEYS[1], "lists", value, ARGV[1], value)
  return revision
`;

export class CacheService {
  private redis: Redis | null = null;
  private redisReadyWait: Promise<Redis | null> | undefined;
  private memory = new Map<string, { value: string; expiresAt: number; bytes: number }>();
  private memoryBytes=0;
  private readonly memoryLimit=16*1024*1024;
  private readonly memoryEntries=512;
  private readonly inFlight=new Map<string,Promise<unknown>>();
  private counters={redisHits:0,memoryHits:0,misses:0,redisFailures:0,evictions:0,coalesced:0};
  private countersSince=Date.now();

  performanceSnapshot(){return {...this.counters,since:new Date(this.countersSince).toISOString(),memoryEntries:this.memory.size,memoryBytes:this.memoryBytes,memoryLimitBytes:this.memoryLimit,maxEntries:this.memoryEntries,inFlight:this.inFlight.size,scope:"current backend process" as const}}
  private forget(key:string):boolean {const old=this.memory.get(key);if(!old)return false;this.memoryBytes-=old.bytes;return this.memory.delete(key)}
  private clearMemory(){this.memory.clear();this.memoryBytes=0}
  /** Only callers supplying an identical versioned key share a pending cache miss. */
  load<T>(key:string,loader:()=>Promise<T>):Promise<T>{
    const existing=this.inFlight.get(key);if(existing){this.counters.coalesced++;return existing as Promise<T>}
    if(this.inFlight.size>=128)return loader();
    const work=Promise.resolve().then(loader).finally(()=>{if(this.inFlight.get(key)===work)this.inFlight.delete(key)});
    this.inFlight.set(key,work);return work;
  }
  private version = Date.now();
  private pendingVersion: number | null = null;
  private versionOperation: { pending: number | null; result: Promise<number> } | undefined;
  private lastWarning = new Map<string, number>();
  private localPostListVersion = 0;
  private localPostVersions = new Map<string, number>();
  private pendingPosts = new Map<string, number>();
  private postSync: Promise<void> | undefined;

  constructor(redisUrl: string | null, private readonly logging = true, private readonly generationKey = versionKey) {
    if (!redisUrl) return;
    try {
      this.redis = new Redis(redisUrl, {
        ...(new URL(redisUrl).protocol === "rediss:" ? { tls: { rejectUnauthorized: true } } : {}),
        lazyConnect: true,
        enableOfflineQueue: false,
        autoResendUnfulfilledCommands: false,
        connectTimeout: 1000,
        commandTimeout: 1000,
        maxRetriesPerRequest: 0,
        retryStrategy: (attempt) => Math.min(250 * 2 ** Math.min(attempt - 1, 5), 5000)
      });
      this.redis.on("error", (error) => this.reportFailure("connection", error));
      this.redis.on("ready", () => {
        this.clearMemory();
        if (this.logging) console.info("[redis] Connection ready");
        if (this.pendingVersion !== null) void this.getVersion();
        if (this.pendingPosts.size) void this.syncPostVersions();
      });
      void this.redis.connect().catch((error: unknown) => this.reportFailure("connection", error));
    } catch (error) {
      this.reportFailure("initialization", error);
    }
  }

  reportFailure(operation: string, error: unknown): void {
    this.counters.redisFailures++;
    const now = Date.now();
    if (!this.logging || now - (this.lastWarning.get(operation) ?? 0) < 30_000) return;
    this.lastWarning.set(operation, now);
    const code = error instanceof Error && "code" in error && typeof error.code === "string" &&
      /^(ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE|ENETUNREACH|EHOSTUNREACH|EAI_AGAIN|ENOTFOUND)$/.test(error.code)
      ? error.code : "REDIS_ERROR";
    console.warn("[redis] Operation failed", { operation, code });
  }

  async get<T>(key: string): Promise<T | null> {
    const redis = this.pendingVersion === null && this.pendingPosts.size === 0 ? this.getRedisClient() : null;
    if (redis) {
      try {
        const raw = await redis.get(key);
        if(raw!==null){const value=JSON.parse(raw) as T;this.counters.redisHits++;return value}
        this.counters.misses++;return null;
      } catch (error) {
        this.reportFailure("cache_read", error);
      }
    }
    const item = this.memory.get(key);
    if (!item) {this.counters.misses++;return null;}
    if (Date.now() >= item.expiresAt) {
      this.forget(key);this.counters.misses++;
      return null;
    }
    this.memory.delete(key);this.memory.set(key,item);this.counters.memoryHits++;
    return JSON.parse(item.value) as T;
  }

  async set(key: string, data: unknown, ttlSeconds = 300): Promise<void> {
    const serialized = JSON.stringify(data);
    const redis = this.pendingVersion === null && this.pendingPosts.size === 0 ? this.getRedisClient() : null;
    if (redis) {
      try {
        await redis.set(key, serialized, "EX", ttlSeconds);
        return;
      } catch (error) {
        this.reportFailure("cache_write", error);
      }
    }
    const bytes=Buffer.byteLength(serialized)+Buffer.byteLength(key);
    this.forget(key);
    if (bytes>1024*1024) return; // large responses are not duplicated in fallback RAM
    while(this.memory.size>=this.memoryEntries||this.memoryBytes+bytes>this.memoryLimit){
      const oldest=this.memory.keys().next().value;if(oldest===undefined)break;this.forget(oldest);this.counters.evictions++;
    }
    this.memory.set(key,{value:serialized,expiresAt:Date.now()+ttlSeconds*1000,bytes});this.memoryBytes+=bytes;
  }

  async del(key: string): Promise<void> {
    this.forget(key);
    const redis = this.getRedisClient();
    if (redis) {
      try {
        await redis.del(key);
      } catch (error) {
        this.reportFailure("cache_delete", error);
      }
    }
  }


  async maintainResponseCache(mode: "count" | "expired" | "all") {
    const redis = this.getRedisClient();
    if (this.redis && !redis && mode === "all") throw new Error("Redis response cache is unavailable.");
    const now = Date.now();
    const local = new Set<string>(), expired = new Set<string>();
    for (const [key, entry] of this.memory) {
      if (!responseCacheKey.test(key)) continue;
      local.add(key);
      if (entry.expiresAt <= now) expired.add(key);
    }
    if (mode === "expired") {
      for (const key of expired) this.forget(key);
      return { expired: expired.size, total: local.size, removed: expired.size, skipped: 0, errors: [] as string[], partial: false };
    }
    if (!redis && this.redis) return { expired: expired.size, total: local.size, removed: 0, skipped: 0, errors: [] as string[], partial: true };

    // Complete the bounded read-only scan first. No cleanup is performed if the
    // Redis inventory is unavailable. Use sets so local and Redis copies of a
    // logical cache key are counted only once.
    const liveKeys = new Set<string>(), seen = new Set<string>();
    if (redis) {
      let cursor = "0", batches = 0;
      do {
        if (++batches > 500) throw new Error("Response cache scan exceeded its maintenance limit.");
        const [next, keys] = await redis.scan(cursor, "MATCH", "cf:v*", "COUNT", 200);
        cursor = next;
        const batch = keys.filter(key => {
          if (!responseCacheKey.test(key) || seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        if (!batch.length) continue;
        const pipeline = redis.pipeline();
        for (const key of batch) pipeline.pttl(key);
        const rows = await pipeline.exec();
        if (!rows || rows.length !== batch.length) throw new Error("Incomplete response cache inventory.");
        for (const [i, [error, value]] of rows.entries()) {
          if (error) throw error;
          if (typeof value === "number" && value >= 0) liveKeys.add(batch[i]!);
        }
      } while (cursor !== "0");
    }
    const unique = new Set([...local, ...liveKeys]);
    const removed = new Set<string>(), errors: string[] = [];
    let skipped = 0;
    if (mode === "all") {
      if (redis) {
        const keys = [...liveKeys];
        for (let offset = 0; offset < keys.length; offset += 200) {
          const batch = keys.slice(offset, offset + 200);
          try {
            const pipeline = redis.pipeline();
            for (const key of batch) pipeline.eval("if redis.call('PTTL',KEYS[1]) >= 0 then return redis.call('UNLINK',KEYS[1]) end return 0", 1, key);
            const rows = await pipeline.exec();
            if (!rows || rows.length !== batch.length) throw new Error("Incomplete cache cleanup response.");
            for (const [i, [error, value]] of rows.entries()) {
              if (error) { errors.push("A response-cache key could not be removed."); skipped++; }
              else if (value === 1) removed.add(batch[i]!);
              else skipped++;
            }
          } catch {
            errors.push("Response-cache cleanup interrupted; some Redis key outcomes could not be verified.");
            skipped += keys.length - offset;
            break;
          }
        }
      }
      for (const key of local) if (this.forget(key)) removed.add(key);
    }
    return { expired: expired.size, total: unique.size, removed: removed.size, skipped, errors, partial: false };
  }

  async bumpVersion(): Promise<number> {
    this.version = Math.max(Date.now(), this.version + 1);
    this.pendingVersion = this.version;
    this.clearMemory();
    return this.getVersion();
  }

  getVersion(): Promise<number> {
    // Serializing version operations prevents a late read from overwriting a
    // local bump, and keeps failed offline invalidations pending until recovery.
    const pending = this.pendingVersion;
    if (this.versionOperation?.pending === pending) return this.versionOperation.result;
    const previous = this.versionOperation?.result ?? Promise.resolve();
    const result = previous.then(async () => {
      const redis = this.getRedisClient();
      if (!redis || this.pendingVersion !== pending) return this.version;
      try {
        const shared = await redis.eval(syncVersionScript, 1, this.generationKey,
          String(pending ?? Date.now()), pending === null ? "0" : "1");
        if (typeof shared !== "number" || !Number.isSafeInteger(shared) || shared < 1) {
          throw new Error("Invalid cache generation");
        }
        if (this.pendingVersion === pending) {
          this.pendingVersion = null;
          this.version = shared;
        }
      } catch (error) {
        this.reportFailure("cache_version", error);
      }
      return this.version;
    }).finally(() => {
      if (this.versionOperation?.result === result) this.versionOperation = undefined;
    });
    this.versionOperation = { pending, result };
    return result;
  }

  /** A manual post refresh invalidates only that detail and post listings. */
  async bumpPostVersion(slug: string): Promise<void> {
    const revision = Math.max(Date.now(), this.localPostListVersion + 1);
    this.pendingPosts.set(slug, revision);
    this.localPostListVersion = revision;
    this.localPostVersions.set(slug, revision);
    await this.postSync;
    await this.syncPostVersions();
  }

  async getPostVersion(slug?: string): Promise<number> {
    if (this.pendingPosts.size) await this.syncPostVersions();
    const local = () => slug === undefined ? this.localPostListVersion : this.localPostVersions.get(slug) ?? 0;
    const redis = this.pendingPosts.size === 0 ? this.getRedisClient() : null;
    if (!redis) return local();
    try {
      const value = Number(await redis.hget(this.scopedGenerationKey, slug === undefined ? "lists" : "post:" + slug));
      if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid scoped cache generation");
      // An invalidation may have been queued while the read was in flight.
      if (this.pendingPosts.size) return local();
      if (slug === undefined) this.localPostListVersion = Math.max(this.localPostListVersion, value);
      else if (value > 0) this.localPostVersions.set(slug, value);
      return value;
    } catch (error) {
      this.reportFailure("cache_scope_read", error);
      return local();
    }
  }

  private get scopedGenerationKey(): string { return this.generationKey + ":scopes"; }

  private syncPostVersions(): Promise<void> {
    if (this.postSync) return this.postSync;
    const redis = this.getRedisClient();
    if (!redis || this.pendingPosts.size === 0) return Promise.resolve();
    this.postSync = (async () => {
      // Both fields advance in one Redis operation; old response keys expire independently.
      for (const [slug, requested] of this.pendingPosts) {
        try {
          const revision = await redis.eval(syncPostVersionScript, 1, this.scopedGenerationKey, "post:" + slug, String(requested));
          if (typeof revision !== "number" || !Number.isSafeInteger(revision)) throw new Error("Invalid scoped cache generation");
          this.localPostListVersion = Math.max(this.localPostListVersion, revision);
          if (this.pendingPosts.get(slug) === requested) {
            this.localPostVersions.set(slug, revision);
            this.pendingPosts.delete(slug);
          }
        } catch (error) {
          this.reportFailure("cache_scope_invalidate", error);
          break;
        }
      }
    })().finally(() => { this.postSync = undefined; });
    return this.postSync;
  }

  isRedisConnected(): boolean {
    return this.redis?.status === "ready";
  }

  getRedisClient(): Redis | null {
    return this.isRedisConnected() ? this.redis : null;
  }

  /** Cold serverless instances can receive credential requests before the TLS
   * connection emits ready. Wait once per instance, with a hard time bound.
   * This does not create a fallback counter or relax the shared limit. */
  waitForRedisReady(): Promise<Redis | null> {
    const ready = this.getRedisClient();
    if (ready) return Promise.resolve(ready);
    const client = this.redis;
    if (!client || client.status === "end") return Promise.resolve(null);
    if (this.redisReadyWait) return this.redisReadyWait;
    const pending = new Promise<Redis | null>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        client.off("ready", finish);
        client.off("end", finish);
        resolve(this.getRedisClient());
      };
      const timer = setTimeout(finish, 2500);
      client.once("ready", finish);
      client.once("end", finish);
      if (this.getRedisClient() || client.status === "end") finish();
    });
    this.redisReadyWait = pending.finally(() => { this.redisReadyWait = undefined; });
    return this.redisReadyWait;
  }

  close(): void {
    this.redis?.disconnect();
  }
}

export const cache = new CacheService(env.NODE_ENV === "test" ? null : env.REDIS_URL, env.NODE_ENV !== "test");
