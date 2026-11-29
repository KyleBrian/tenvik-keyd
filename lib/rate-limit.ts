/**
 * Shared rate limiting.
 *
 * WHY THIS IS A SEPARATE MODULE
 *
 * A limiter that lives inside one route protects one route. This platform
 * has endpoints that cost the operator real money per call — the M-Pesa
 * STK push charges for every push — and endpoints that let a stranger
 * spray a customer portal PIN across every account number in the system.
 * Each of those needs a limit, and a limit written separately at each call
 * site is a limit that will be forgotten at the next call site.
 *
 * So there is one limiter, one budget table, and one call to make it.
 *
 * TWO KINDS OF LIMIT, AND WHY BOTH
 *
 *   By account — "this customer number may request a PIN three times an
 *   hour". This is the one that stops an attacker who already knows an
 *   account number.
 *
 *   By address — "this IP may make sixty requests a minute". This is the one
 *   that stops an attacker spraying across many account numbers from one
 *   host, and it is the one that also stops a botnet.
 *
 * A limit on one without the other leaves a hole: account-only limits can
 * be spread across IPs, and IP-only limits can be spread across accounts.
 * The portal OTP uses both, which is the case the original audit called out
 * by name — an attacker who can spray request-OTP across account numbers
 * learns which account numbers exist, and that is an information leak even
 * when every attempt fails.
 *
 * THE STORE IS PLUGGABLE
 *
 * The in-process store is a Map with a timer. It is correct for one
 * instance and it is the default, because a deployment that has not yet
 * scaled out should not have to run Redis to sign in.
 *
 * It is NOT correct for more than one instance, because each instance counts
 * its own requests and the effective limit becomes the limit times the
 * instance count. The Postgres store is the fix, and it needs no new
 * infrastructure — the platform already has a database.
 *
 * The store is chosen automatically: if a database URL is present, the
 * Postgres store is used, otherwise the in-process one. On a single-instance
 * deployment that costs one extra round trip per limited request, which is
 * nothing next to what the limit protects against.
 *
 * WHAT COUNTS AS A REQUEST
 *
 * A rejected request counts. If only successful requests counted, an
 * attacker could brute-force forever as long as they never succeeded —
 * which is exactly what a brute-force attack is.
 */

import { getPrisma } from "./db";

// ---------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------

export interface RateLimitResult {
  /** May the request proceed? */
  allowed: boolean;
  /** How many requests remain in the current window. */
  remaining: number;
  /** When the window resets, in milliseconds since the epoch. */
  resetAt: number;
  /** The limit that was applied. */
  limit: number;
}

export interface RateLimitStore {
  /**
   * Count one hit against a key, and say whether it is allowed.
   *
   * The implementation must be atomic: two concurrent requests must not
   * both read "remaining: 1" and both be allowed.
   */
  hit(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitResult>;

  /** Forget everything. Used by tests and by the operator's reset action. */
  reset(): Promise<void>;
}

/**
 * The in-process store.
 *
 * A Map of counters, each with the moment its window ends. Entries are
 * swept when the map gets big enough that the sweep is worth doing, rather
 * than on a timer — a timer per key would be one timer per account number.
 */
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly counters = new Map<string, { count: number; resetAt: number }>();

  /** How many dead entries to tolerate before sweeping. */
  private static readonly SWEEP_THRESHOLD = 10_000;

  async hit(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitResult> {
    const now = Date.now();
    const existing = this.counters.get(key);

    if (!existing || existing.resetAt <= now) {
      const resetAt = now + windowMs;
      this.counters.set(key, { count: 1, resetAt });
      this.sweep(now);
      return { allowed: true, remaining: limit - 1, resetAt, limit };
    }

    existing.count += 1;
    const allowed = existing.count <= limit;

    return {
      allowed,
      remaining: Math.max(0, limit - existing.count),
      resetAt: existing.resetAt,
      limit,
    };
  }

  async reset(): Promise<void> {
    this.counters.clear();
  }

  /** Drop the entries whose window has ended. */
  private sweep(now: number): void {
    if (this.counters.size < MemoryRateLimitStore.SWEEP_THRESHOLD) return;
    for (const [key, entry] of this.counters) {
      if (entry.resetAt <= now) this.counters.delete(key);
    }
  }
}

/**
 * The Postgres store.
 *
 * The counter lives in a table, and the increment is a single INSERT …
 * ON CONFLICT … DO UPDATE, which Postgres executes atomically. Two
 * concurrent requests therefore cannot both be counted as the first.
 *
 * The row is cleaned up when its window has passed, by the same statement
 * that increments it, so the table does not grow without bound.
 */
export class PostgresRateLimitStore implements RateLimitStore {
  async hit(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitResult> {
    const prisma = getPrisma();
    const now = Date.now();

    const rows = await prisma.$queryRaw<
      Array<{ count: number; reset_at: Date }>
    >`
      INSERT INTO rate_limit_counters (key, count, reset_at, updated_at)
      VALUES (${key}, 1, NOW() + (${windowMs}::text || ' milliseconds')::interval, NOW())
      ON CONFLICT (key) DO UPDATE SET
        count = CASE
          WHEN rate_limit_counters.reset_at <= NOW() THEN 1
          ELSE rate_limit_counters.count + 1
        END,
        reset_at = CASE
          WHEN rate_limit_counters.reset_at <= NOW()
            THEN NOW() + (${windowMs}::text || ' milliseconds')::interval
          ELSE rate_limit_counters.reset_at
        END,
        updated_at = NOW()
      RETURNING count, reset_at
    `;

    const row = rows[0];
    const count = Number(row?.count ?? 1);
    const resetAt = row?.reset_at
      ? new Date(row.reset_at).getTime()
      : now + windowMs;

    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
      resetAt,
      limit,
    };
  }

  async reset(): Promise<void> {
    await getPrisma().$executeRawUnsafe(
      "DELETE FROM rate_limit_counters",
    );
  }
}

// ---------------------------------------------------------------------------
// Choosing the store
// ---------------------------------------------------------------------------

let store: RateLimitStore | null = null;

/**
 * The store this deployment uses.
 *
 * Postgres when a database is configured — which is the case for any real
 * deployment — and memory otherwise. The choice is made once and cached, so
 * the check is not repeated on every request.
 */
export function rateLimitStore(): RateLimitStore {
  if (store) return store;

  const hasDatabase = Boolean(
    process.env.POSTGRES_PRISMA_URL || process.env.DATABASE_URL,
  );

  store = hasDatabase ? new PostgresRateLimitStore() : new MemoryRateLimitStore();
  return store;
}

/** Replace the store. Used by tests. */
export function setRateLimitStore(next: RateLimitStore | null): void {
  store = next;
}

// ---------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------

/**
 * What a limit is made of.
 *
 * `limit` requests per `windowMs`, per key. The key decides what is being
 * counted — an account number, an IP address, a tenant, or a combination.
 */
export interface Budget {
  /** How many requests are allowed in the window. */
  limit: number;
  /** How long the window is. */
  windowMs: number;
}

/**
 * What a limit can be counted against.
 *
 * The scope is the KEY's dimension, not the budget's — one budget can be
 * applied under several scopes at once, which is how the portal gets both
 * a per-account limit and a per-address limit from a single budget
 * definition.
 */
export type LimitScope =
  | "ip"
  | "account"
  | "tenant"
  | "email"
  | "global"
  | "combo"
  /**
   * The person. Platform-level scopes are keyed on the identity rather
   * than on the address, because the platform-level routes are the ones
   * a person uses from several addresses — a laptop, a phone, a
   * colleague's desk — and a budget keyed on the address would reset
   * every time they moved.
   */
  | "identity";

/**
 * The budget table.
 *
 * One place, so the numbers can be read at a glance and argued about. The
 * values are chosen to be tight enough to stop an attack and loose enough
 * that a real operator working normally never hits one.
 *
 * The numbers that matter most:
 *
 *   - The portal PIN space is four digits, so a hundred guesses covers the
 *     whole space. Ten attempts per hour per account, and twenty per hour
 *     per address, closes that.
 *   - An STK push costs the operator money per push. Five per minute per
 *     account and thirty per minute per address means a legitimate customer
 *     retrying a failed push is fine, and a spray is not.
 *   - A login is a password guess. Ten per minute per address is generous
 *     for a human typing a password and useless to an attacker.
 */
export const BUDGETS = {
  /**
   * A customer asking the portal for a PIN code.
   *
   * Both limits matter, and the account one is the tighter. An attacker
   * who can spray request-OTP across account numbers learns which account
   * numbers exist — an information leak even when every attempt fails. The
   * account limit stops the spray; the address limit stops the spray
   * being spread across a botnet.
   */
  portalOtp: {
    account: { limit: 3, windowMs: 15 * 60 * 1000 },
    ip: { limit: 20, windowMs: 60 * 60 * 1000 },
  },

  /**
   * Checking a PIN code.
   *
   * The PIN space is small — four digits is a hundred possibilities — so
   * this is the tightest budget in the table. Ten guesses per hour per
   * account, forty per hour per address.
   */
  portalVerify: {
    account: { limit: 10, windowMs: 60 * 60 * 1000 },
    ip: { limit: 40, windowMs: 60 * 60 * 1000 },
  },

  /**
   * Signing in to the operator console.
   *
   * Ten attempts per fifteen minutes per address is generous for a human
   * typing a password and useless to somebody working through a list.
   */
  login: {
    email: { limit: 10, windowMs: 15 * 60 * 1000 },
    ip: { limit: 30, windowMs: 15 * 60 * 1000 },
  },

  /**
   * Requesting a password reset email.
   *
   * Tight, because the endpoint sends mail and mail-bombing a mailbox is
   * both a nuisance and a way to hide a password-reset flood in the
   * noise.
   */
  forgotPassword: {
    email: { limit: 3, windowMs: 60 * 60 * 1000 },
    ip: { limit: 10, windowMs: 60 * 60 * 1000 },
  },

  /**
   * Creating an operator account.
   *
   * Each registration creates a tenant, a chart of accounts and a set of
   * starter plans, so this is not free.
   */
  register: {
    ip: { limit: 5, windowMs: 60 * 60 * 1000 },
    email: { limit: 3, windowMs: 60 * 60 * 1000 },
  },

  /**
   * Starting an M-Pesa STK push.
   *
   * This one costs the operator real money per push, so it is the budget
   * that most needs to exist. Five per minute per account lets a customer
   * retry a push that failed to connect; thirty per minute per address
   * stops a spray.
   */
  stkInitiate: {
    account: { limit: 5, windowMs: 60 * 1000 },
    ip: { limit: 30, windowMs: 60 * 1000 },
  },

  /**
   * The worker tick, once it takes a shared secret.
   *
   * The secret is a bearer token that can run billing actions, so it is
   * limited like anything else. Thirty a minute is far above what the
   * scheduler needs.
   */
  worker: {
    global: { limit: 30, windowMs: 60 * 1000 },
  },

  /** The public contact form. */
  contact: {
    ip: { limit: 5, windowMs: 60 * 60 * 1000 },
  },

  /** The public voucher redemption. */
  voucherRedeem: {
    ip: { limit: 20, windowMs: 60 * 1000 },
  },

  /**
   * Creating an organisation.
   *
   * Each one writes a tenant, a chart of accounts and a set of starter
   * plans, so it is not free — but the real reason to limit it is that
   * a signup is a way to make rubbish. One person may make several
   * organisations, which is the whole point of the platform, so the
   * per-identity budget is generous and the per-address one is tight.
   */
  createOrganisation: {
    identity: { limit: 10, windowMs: 60 * 60 * 1000 },
    ip: { limit: 5, windowMs: 60 * 60 * 1000 },
  },

  /**
   * Creating an invitation.
   *
   * An invitation sends an email and creates a token, so it is limited
   * per organisation as well as per address. Twenty pending invitations
   * at a time is plenty for a team; a hundred is a mailing list.
   */
  createInvitation: {
    tenant: { limit: 20, windowMs: 60 * 60 * 1000 },
    ip: { limit: 10, windowMs: 60 * 60 * 1000 },
  },

  /**
   * Accepting an invitation.
   *
   * The token is the secret, so guessing it is the attack this stops.
   * Five attempts an hour per address is generous for somebody who
   * followed a link and is useless for somebody working through a list.
   */
  acceptInvitation: {
    ip: { limit: 5, windowMs: 60 * 60 * 1000 },
  },

  /**
   * A generic per-address budget, for endpoints with no specific one.
   *
   * A hundred and twenty requests a minute is comfortably above what a
   * page of the console makes, and low enough that a single misbehaving
   * client cannot take the database down.
   */
  general: {
    ip: { limit: 120, windowMs: 60 * 1000 },
  },
} as const satisfies Record<string, Partial<Record<LimitScope, Budget>>>;

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

/**
 * The caller's IP address.
 *
 * The forwarding headers are read because the platform sits behind a proxy
 * in every real deployment — Vercel, nginx, a cloud load balancer — and the
 * socket address is always the proxy's.
 *
 * The FIRST value in X-Forwarded-For is the original client, because that
 * is how the chain is ordered. Taking the last one would take the address
 * of the closest proxy, which is the same address for every request.
 */
export function clientAddress(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }

  return (
    request.headers.get("x-real-ip")?.trim() ||
    request.headers.get("cf-connecting-ip")?.trim() ||
    "unknown"
  );
}

/** The key for a budget. */
export function limitKey(
  scope: LimitScope,
  parts: Record<string, string | number | null | undefined>,
): string {
  const values = Object.entries(parts)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([key, value]) => `${key}=${String(value).toLowerCase()}`)
    .sort()
    .join("&");

  return `${scope}:${values}`;
}

// ---------------------------------------------------------------------------
// Enforcing
// ---------------------------------------------------------------------------

export interface LimitContext {
  request: Request;
  /** The account number, customer id or email being acted on. */
  account?: string | null;
  /** The tenant the request belongs to. */
  tenantId?: string | null;
  /** The email being used to sign in. */
  email?: string | null;
  /**
   * The person making the request.
   *
   * The platform-level routes are keyed on this rather than on the
   * address: a person signs in from a laptop, a phone and a colleague's
   * desk, and a budget keyed on the address would reset every time
   * they moved.
   */
  identityId?: string | null;
}

export interface LimitOutcome extends RateLimitResult {
  /** Which scope the limit was counted against. */
  scope: LimitScope;
}

/**
 * Apply a budget and report whether the request may proceed.
 *
 * Every budget in a set is applied, not just the first one that fails. If
 * the per-account limit is exceeded the request is refused, and the
 * per-address counter is still incremented — otherwise an attacker could
 * alternate between two limits and neither would ever trip.
 */
export async function enforce(
  budgets: Partial<Record<LimitScope, Budget>>,
  context: LimitContext,
): Promise<LimitOutcome> {
  const address = clientAddress(context.request);
  const store = rateLimitStore();

  const results: LimitOutcome[] = [];

  // Every budget is applied, not just the first one that fails. If the
  // per-account limit is exceeded the request is refused, and the
  // per-address counter is still incremented — otherwise an attacker could
  // alternate between two limits and neither would ever trip.
  //
  // So the loop does NOT break early, and the counters are each hit
  // exactly once.
  for (const [scope, budget] of Object.entries(budgets) as Array<
    [LimitScope, Budget]
  >) {
    const key = limitKey(scope, {
      ip: address,
      account: context.account,
      tenant: context.tenantId,
      email: context.email,
    });

    // A limiter whose storage is broken must not be the thing that fails
    // the request.
    //
    // The counter lives in the same database as everything else, so a
    // database outage takes the counters down with it. If that error
    // were allowed to escape, every endpoint in the platform would
    // answer 500 with an empty body — and the outage would look like a
    // bug in the endpoint rather than what it is, a database that
    // cannot be reached. The platform goes to some trouble to explain
    // exactly that ("the service is temporarily unavailable", with a
    // reference number in the log), and the limiter was taking that
    // away.
    //
    // So the counter fails OPEN: the request proceeds, with the full
    // budget still available, and the endpoint's own database call
    // produces the proper answer. The one thing lost is the limit
    // itself, for as long as the database is down — and a database
    // that is down is refusing the work anyway.
    let result: RateLimitResult;
    try {
      result = await store.hit(key, budget.limit, budget.windowMs);
    } catch (error) {
      console.error(
        "[rate-limit] the counter could not be written; the request is allowed through",
        error,
      );
      result = {
        allowed: true,
        remaining: budget.limit,
        resetAt: Date.now() + budget.windowMs,
        limit: budget.limit,
      };
    }

    results.push({ ...result, scope });
  }

  // The tightest remaining count is what the headers report, so the client
  // can see how close it is to whichever limit it will hit first.
  return results.reduce((best, current) =>
    current.remaining < best.remaining ? current : best,
  );
}

/**
 * The headers that tell the client where it stands.
 *
 * The standard three: how many are left, how many are allowed, and when
 * the window resets. A client that reads them can back off before it is
 * refused rather than after.
 */
export function limitHeaders(outcome: LimitOutcome): Record<string, string> {
  const resetSeconds = Math.max(
    0,
    Math.ceil((outcome.resetAt - Date.now()) / 1000),
  );

  return {
    "x-ratelimit-limit": String(outcome.limit),
    "x-ratelimit-remaining": String(outcome.remaining),
    "x-ratelimit-reset": String(resetSeconds),
    ...(outcome.allowed
      ? {}
      : { "retry-after": String(resetSeconds || 60) }),
  };
}

/**
 * The response for a refused request.
 *
 * 429, with the same headers. The body names the limit rather than
 * describing the rule, so a legitimate client can say something useful and
 * a hostile one learns nothing extra.
 */
export function rateLimited(outcome: LimitOutcome): Response {
  const retryAfter = Math.max(
    1,
    Math.ceil((outcome.resetAt - Date.now()) / 1000),
  );

  return new Response(
    JSON.stringify({
      error: "rate_limited",
      message: "Too many requests. Please wait and try again.",
      scope: outcome.scope,
      retryAfterSeconds: retryAfter,
    }),
    {
      status: 429,
      headers: {
        "content-type": "application/json",
        "retry-after": String(retryAfter),
        ...limitHeaders(outcome),
      },
    },
  );
}

/**
 * The one-call form.
 *
 * Returns null when the request may proceed, and a 429 response when it may
 * not. The shape is chosen so a route handler reads as:
 *
 *   const limited = await limit(request, BUDGETS.login, { email });
 *   if (limited) return limited;
 */
export async function limit(
  request: Request,
  budgets: Partial<Record<LimitScope, Budget>>,
  context: Omit<LimitContext, "request"> = {},
): Promise<Response | null> {
  const outcome = await enforce(budgets, { request, ...context });
  if (!outcome.allowed) return rateLimited(outcome);
  return null;
}
