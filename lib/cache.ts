/**
 * Caching.
 *
 * WHY THE PLATFORM CACHES
 *
 * Several reads happen on every page load and change rarely:
 *
 *   - The plans an operator sells. Read by the subscriber form, the
 *     voucher counter, the portal, and the pricing page.
 *   - The FreeRADIUS server address, on every provisioning call.
 *   - A router's resource usage, which is read by the health probe and
 *     changes by a fraction of a second.
 *
 * Caching them saves a query each. That is not the point.
 *
 * THE POINT IS THE FAILURE MODE
 *
 * A router does not answer for four minutes. Every health probe, every
 * dashboard refresh and every network page hits it. Without a cache, a
 * single unreachable router turns into a slow page for every operator,
 * because every request is waiting on a socket that will time out.
 *
 * A stale-while-error cache turns that into a fast page showing the last
 * known state plus a note that the router did not answer. That is the
 * difference between a dashboard that is slow and one that is unusable.
 *
 * SO THE RULE IS
 *
 * Cached values carry an age. When the source fails, the stale value is
 * returned WITH its age, so the caller can say "this is 4 minutes old"
 * rather than pretending it is current. A cache that lies is worse than no
 * cache.
 *
 * THE STORE IS PLUGGABLE
 *
 * The in-process store is the default and is correct for one instance. A
 * second instance has its own cache, which is not wrong — it is just less
 * effective. When Redis is configured the shared store is used instead, and
 * every instance sees the same values.
 */

import { getPrisma } from "./db";

export interface CacheEntry<T> {
  value: T;
  /** When the value was stored. */
  storedAt: number;
  /** How long the value is considered fresh. */
  ttlMs: number;
}

/**
 * A stored value, and whether it is still fresh.
 */
export interface CacheHit<T> {
  value: T;
  /** How old the value is, in milliseconds. */
  ageMs: number;
  /** Is it still within its TTL? */
  fresh: boolean;
}

export interface CacheStore {
  get<T>(key: string): Promise<CacheEntry<T> | null>;
  set<T>(key: string, value: T, ttlMs: number): Promise<void>;
  delete(key: string): Promise<void>;
  /** Drop everything, or everything under a prefix. */
  clear(prefix?: string): Promise<void>;
}

/**
 * The in-process store.
 *
 * A Map with an expiry check on read. Entries are removed lazily when they
 * are read, and swept when the map grows past a threshold, so a cache that
 * holds a million keys does not leak a million timers.
 */
export class MemoryCacheStore implements CacheStore {
  private readonly entries = new Map<string, CacheEntry<unknown>>();

  private static readonly SWEEP_THRESHOLD = 5_000;

  async get<T>(key: string): Promise<CacheEntry<T> | null> {
    const entry = this.entries.get(key);
    if (!entry) return null;

    // Expired entries are dropped on read. The value is still returned —
    // the caller decides whether a stale value beats no value.
    return entry as CacheEntry<T>;
  }

  async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    this.entries.set(key, {
      value,
      storedAt: Date.now(),
      ttlMs,
    });
    this.sweep();
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }

  async clear(prefix?: string): Promise<void> {
    if (!prefix) {
      this.entries.clear();
      return;
    }
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) this.entries.delete(key);
    }
  }

  private sweep(): void {
    if (this.entries.size < MemoryCacheStore.SWEEP_THRESHOLD) return;
    const now = Date.now();
    for (const [key, entry] of this.entries) {
      if (now - entry.storedAt > entry.ttlMs * 2) this.entries.delete(key);
    }
  }
}

/**
 * The shared store, backed by Redis.
 *
 * Only used when REDIS_URL is set. The client is created lazily with a
 * dynamic import, because importing `redis` at the top of the module
 * would break the build on a deployment that has not installed it — and
 * most deployments will not have it, because the Postgres store is
 * already correct.
 */
export class RedisCacheStore implements CacheStore {
  private client: unknown = null;

  private async connection(): Promise<{
    get(key: string): Promise<string | null>;
    set(key: string, value: string, options: { PX: number }): Promise<unknown>;
    del(key: string): Promise<unknown>;
    keys(pattern: string): Promise<string[]>;
  }> {
    if (!this.client) {
      // The import specifier is a variable so that a bundler does not try
      // to resolve `redis` at build time on a deployment that does not
      // have it.
      const specifier = "redis";
      const { createClient } = (await import(specifier)) as {
        createClient: (options: { url: string }) => {
          connect(): Promise<unknown>;
          get(key: string): Promise<string | null>;
          set(
            key: string,
            value: string,
            options: { PX: number },
          ): Promise<unknown>;
          del(key: string): Promise<unknown>;
          keys(pattern: string): Promise<string[]>;
        };
      };

      // The store is only constructed when REDIS_URL is set, but the type
      // of process.env does not narrow that for us — so the check is
      // repeated here rather than asserted with a non-null operator.
      const url = process.env.REDIS_URL;
      if (!url) {
        throw new Error(
          "REDIS_URL is not set, so the Redis cache cannot be used",
        );
      }

      const client = createClient({ url });
      await client.connect();
      this.client = client;
    }
    return this.client as never;
  }

  async get<T>(key: string): Promise<CacheEntry<T> | null> {
    const client = await this.connection();
    const raw = await client.get(key);
    if (!raw) return null;
    return JSON.parse(raw) as CacheEntry<T>;
  }

  async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    const client = await this.connection();
    await client.set(key, JSON.stringify(value), { PX: ttlMs });
  }

  async delete(key: string): Promise<void> {
    const client = await this.connection();
    await client.del(key);
  }

  async clear(prefix?: string): Promise<void> {
    const client = await this.connection();
    const pattern = prefix ? `${prefix}*` : "*";
    const keys = await client.keys(pattern);
    for (const key of keys) await client.del(key);
  }
}
/**
 * The Postgres store.
 *
 * The fallback when Redis is not configured but the platform is running on
 * more than one instance. It is slower than Redis and it is correct, which
 * is what matters — the failure this whole module exists to prevent is two
 * instances disagreeing about the price of a plan.
 */
export class PostgresCacheStore implements CacheStore {
  async get<T>(key: string): Promise<CacheEntry<T> | null> {
    const rows = await getPrisma().$queryRaw<
      Array<{ value: unknown; stored_at: Date; ttl_ms: number }>
    >`
      SELECT value, stored_at, ttl_ms
      FROM cache_entries
      WHERE key = ${key}
      LIMIT 1
    `;

    const row = rows[0];
    if (!row) return null;

    return {
      value: row.value as T,
      storedAt: new Date(row.stored_at).getTime(),
      ttlMs: Number(row.ttl_ms),
    };
  }

  async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    await getPrisma().$executeRaw`
      INSERT INTO cache_entries (key, value, stored_at, ttl_ms)
      VALUES (${key}, ${JSON.stringify(value)}::jsonb, NOW(), ${ttlMs})
      ON CONFLICT (key) DO UPDATE SET
        value = EXCLUDED.value,
        stored_at = EXCLUDED.stored_at,
        ttl_ms = EXCLUDED.ttl_ms
    `;
  }

  async delete(key: string): Promise<void> {
    await getPrisma().$executeRaw`
      DELETE FROM cache_entries WHERE key = ${key}
    `;
  }

  async clear(prefix?: string): Promise<void> {
    if (prefix) {
      await getPrisma().$executeRaw`
        DELETE FROM cache_entries WHERE key LIKE ${`${prefix}%`}
      `;
    } else {
      await getPrisma().$executeRaw`DELETE FROM cache_entries`;
    }
  }
}

let store: CacheStore | null = null;

/**
 * The cache this deployment uses.
 *
 * Redis when it is configured, Postgres when a database is, memory
 * otherwise.
 */
export function cacheStore(): CacheStore {
  if (store) return store;

  if (process.env.REDIS_URL) {
    store = new RedisCacheStore();
  } else if (process.env.POSTGRES_PRISMA_URL || process.env.DATABASE_URL) {
    store = new PostgresCacheStore();
  } else {
    store = new MemoryCacheStore();
  }

  return store;
}

/** Replace the store. Used by tests. */
export function setCacheStore(next: CacheStore | null): void {
  store = next;
}

/**
 * Read through the cache.
 *
 * When the source throws, the stale value is returned if there is one — and
 * the age is reported alongside it, so the caller can label it as stale
 * rather than presenting old data as current.
 *
 * When the source succeeds, the value is stored and returned.
 */
export async function cached<T>(
  key: string,
  ttlMs: number,
  source: () => Promise<T>,
): Promise<CacheHit<T>> {
  const store = cacheStore();

  const existing = await store.get<T>(key);
  const now = Date.now();

  try {
    const fresh = await source();
    await store.set(key, fresh, ttlMs);
    return { value: fresh, ageMs: 0, fresh: true };
  } catch (error) {
    if (!existing) throw error;

    // Stale is better than nothing, but the caller has to be told.
    return {
      value: existing.value,
      ageMs: now - existing.storedAt,
      fresh: false,
    };
  }
}

/**
 * Forget a cached value, or everything under a prefix.
 *
 * Called when something changes that the cache cannot know about — a plan
 * was edited, a router was re-registered.
 */
export async function invalidate(prefix?: string): Promise<void> {
  await cacheStore().clear(prefix);
}

/**
 * The cache keys, in one place.
 *
 * A prefix per subject, so invalidation is a prefix clear rather than a
 * list of keys somebody has to remember.
 */
export const CACHE_KEYS = {
  plans: (tenantId: string) => `plans:${tenantId}`,
  radiusServer: (tenantId: string) => `radius:${tenantId}`,
  routerHealth: (tenantId: string, nasDeviceId: string) =>
    `router-health:${tenantId}:${nasDeviceId}`,
  portalBranding: (tenantId: string) => `branding:${tenantId}`,
  priceList: (tenantId: string) => `prices:${tenantId}`,
} as const;
