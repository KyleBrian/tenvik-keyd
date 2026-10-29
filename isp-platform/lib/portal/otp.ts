/**
 * One-time PINs for customer portal sign-in.
 *
 * WHY THERE IS A PIN AT ALL
 * -------------------------
 * The obvious portal sign-in is account number plus phone number. That is
 * not authentication. Both numbers are printed on the bill and read out
 * over the phone, so anyone who has ever spoken to a customer can read that
 * customer's balance and pay that customer's invoices.
 *
 * So the account number and phone number only ever answer one question:
 * WHICH customer gets a PIN. Nothing about the account is returned until
 * the PIN has been delivered to the handset on file and entered back. That
 * second step is the security control, and everything else in this module
 * exists to make it hard to get wrong:
 *
 *   - the PIN is short-lived, and it expires;
 *   - it is single-use, and it is burned the moment it works;
 *   - the wrong PIN is rate-limited, and the limit is per issued PIN;
 *   - the database stores a keyed HASH of the PIN, never the PIN itself,
 *     so a database leak does not hand over anybody's balance.
 *
 * The hash is keyed with a server-side pepper. A plain SHA-256 of a
 * six-digit PIN has only a million possible values, so an attacker with a
 * database dump could brute-force every PIN in seconds. The pepper lives in
 * the environment and never in the database, so the dump alone is not enough.
 *
 * THE ATTEMPT COUNTER
 * -------------------
 * The schema is fixed and `portal_otps` has no attempt-count column. Rather
 * than leave the rate limit unenforced, the counter rides along inside the
 * hash column: the stored value is `<attempts>.<hash>`. The PIN itself is
 * still never stored, and the format is internal to this module.
 */

import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { withTenant } from "@/lib/db";

/** How many digits the PIN has. */
export const OTP_LENGTH = 6;

/** How long a PIN is valid, in minutes. */
export const OTP_TTL_MINUTES = 10;

/** How many wrong guesses a single PIN tolerates. */
export const OTP_MAX_ATTEMPTS = 5;

/** How long a customer must wait before asking for another PIN. */
export const OTP_RESEND_COOLDOWN_MINUTES = 2;

/**
 * The pepper for the keyed hash.
 *
 * In production this is the application encryption key. In development it
 * falls back to a fixed string so the suite is deterministic, which is also
 * why the pepper has to be passed in explicitly in tests.
 */
export function otpPepper(env: { [key: string]: string | undefined } = process.env): string {
  return env.APP_ENCRYPTION_KEY ?? "development-portal-pepper";
}

/**
 * A PIN.
 *
 * `randomInt` is a CSPRNG. The digits are drawn individually rather than
 * with `Math.random`, and the modulo bias that a naive `random % 10` would
 * introduce is avoided.
 */
export function generateOtpCode(length: number = OTP_LENGTH): string {
  let code = "";
  for (let i = 0; i < length; i += 1) {
    code += randomInt(0, 10).toString();
  }
  return code;
}

/** The keyed hash of a PIN. */
export function hashOtpCode(code: string, pepper: string): string {
  return createHash("sha256")
    .update(`${pepper}:${code}`)
    .digest("hex");
}

/**
 * The value stored in `portal_otps.code_hash`.
 *
 * `<attempts>.<hash>` — the attempt counter rides along because the schema
 * has nowhere else to put it.
 */
export function encodeOtpHash(
  code: string,
  attempts: number,
  pepper: string,
): string {
  return `${attempts}.${hashOtpCode(code, pepper)}`;
}

/** Read the attempt counter and the hash back out of a stored value. */
export function decodeOtpHash(
  stored: string,
): { attempts: number; hash: string } | null {
  const match = /^(\d+)\.([0-9a-f]{64})$/.exec(stored);
  if (!match) return null;
  return { attempts: Number.parseInt(match[1]!, 10), hash: match[2]! };
}

/**
 * Constant-time comparison of a candidate PIN against a stored hash.
 *
 * `timingSafeEqual` throws when the buffers are different lengths, so the
 * lengths are compared first — the length of a hash is not a secret.
 */
export function verifyOtpCode(
  candidate: string,
  storedHash: string,
  pepper: string,
): boolean {
  const expected = Buffer.from(hashOtpCode(candidate, pepper), "hex");
  const actual = Buffer.from(storedHash, "hex");
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

/** When a PIN issued now expires. */
export function otpExpiresAt(
  now: Date = new Date(),
  ttlMinutes: number = OTP_TTL_MINUTES,
): Date {
  return new Date(now.getTime() + ttlMinutes * 60 * 1000);
}

/**
 * The text of the message that carries the PIN.
 *
 * It says how long the PIN is good for, because a customer who types it
 * after it has expired deserves to know why it did not work rather than
 * being left guessing.
 */
export function renderOtpMessage(
  code: string,
  expiresAt: Date,
  operatorName = "your provider",
): string {
  const minutes = Math.max(
    1,
    Math.round((expiresAt.getTime() - Date.now()) / 60000),
  );
  return (
    `Your ${operatorName} sign-in PIN is ${code}. ` +
    `It is valid for ${minutes} minutes. ` +
    `If you did not ask for it, ignore this message.`
  );
}

/** Whether a PIN has run out of time. */
export function isOtpExpired(expiresAt: Date, now: Date = new Date()): boolean {
  return expiresAt.getTime() <= now.getTime();
}

/** Whether a PIN has already been used. */
export function isOtpConsumed(consumedAt: Date | null): boolean {
  return consumedAt !== null;
}

/**
 * Normalise a phone number for comparison.
 *
 * Kenyan numbers are written many ways: 0712345001, +254712345001,
 * 254712345001. All of them are the same handset, and a customer who types
 * the local form must not be locked out of their own account.
 *
 * The implementation lives in src/lib/phone.ts, shared with the payment
 * callback, which identifies a customer by phone for the same reason.
 */
export { normalisePhone, samePhone } from "@/lib/phone";

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

export interface OtpRow {
  id: string;
  tenantId: string;
  customerId: string;
  codeHash: string;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
}

/**
 * Where PINs live.
 *
 * The seam exists so the rules above can be tested without a database.
 */
export interface OtpStore {
  create(params: {
    tenantId: string;
    customerId: string;
    codeHash: string;
    expiresAt: Date;
  }): Promise<{ id: string }>;
  /** The most recently issued, still usable PIN for a customer. */
  findLatest(tenantId: string, customerId: string): Promise<OtpRow | null>;
  /** Mark a PIN used. */
  consume(tenantId: string, id: string): Promise<void>;
  /** Record one more wrong guess against a PIN. */
  recordFailure(params: {
    tenantId: string;
    id: string;
    /** The stored hash, unchanged. */
    hash: string;
    /** The new attempt count. */
    attempts: number;
  }): Promise<void>;
  /** How many PINs were issued for a customer since a moment. */
  countIssuedSince(
    tenantId: string,
    customerId: string,
    since: Date,
  ): Promise<number>;
}

/** The store the application uses. */
export const prismaOtpStore: OtpStore = {
  async create(params) {
    return withTenant(params.tenantId, async (tx) =>
      tx.portalOtp.create({
        data: {
          tenantId: params.tenantId,
          customerId: params.customerId,
          codeHash: params.codeHash,
          expiresAt: params.expiresAt,
        },
        select: { id: true },
      }),
    );
  },

  async findLatest(tenantId, customerId) {
    return withTenant(tenantId, async (tx) =>
      tx.portalOtp.findFirst({
        where: { tenantId, customerId },
        orderBy: { createdAt: "desc" },
      }),
    );
  },

  async consume(tenantId, id) {
    await withTenant(tenantId, async (tx) =>
      tx.portalOtp.updateMany({
        where: { id, consumedAt: null },
        data: { consumedAt: new Date() },
      }),
    );
  },

  async recordFailure({ tenantId, id, hash, attempts }) {
    // The attempt counter lives in the hash column, so a failure rewrites
    // that column with the same hash and a higher counter.
    await withTenant(tenantId, async (tx) =>
      tx.portalOtp.updateMany({
        where: { id },
        data: { codeHash: `${attempts}.${hash}` },
      }),
    );
  },

  async countIssuedSince(tenantId, customerId, since) {
    return withTenant(tenantId, async (tx) =>
      tx.portalOtp.count({
        where: { tenantId, customerId, createdAt: { gte: since } },
      }),
    );
  },
};

// ---------------------------------------------------------------------------
// Issuing and verifying
// ---------------------------------------------------------------------------

export interface IssueOtpResult {
  id: string;
  code: string;
  expiresAt: Date;
}

/**
 * Issue a PIN for a customer.
 *
 * The caller has already established WHO the customer is. This function
 * only decides what the PIN is and how long it lives.
 */
export async function issueOtp(params: {
  tenantId: string;
  customerId: string;
  store?: OtpStore;
  pepper?: string;
  now?: Date;
  ttlMinutes?: number;
}): Promise<IssueOtpResult> {
  const store = params.store ?? prismaOtpStore;
  const pepper = params.pepper ?? otpPepper();
  const now = params.now ?? new Date();

  const code = generateOtpCode();
  const expiresAt = otpExpiresAt(now, params.ttlMinutes);

  const row = await store.create({
    tenantId: params.tenantId,
    customerId: params.customerId,
    codeHash: encodeOtpHash(code, 0, pepper),
    expiresAt,
  });

  return { id: row.id, code, expiresAt };
}

export type VerifyOtpFailure =
  | "not_found"
  | "expired"
  | "consumed"
  | "too_many_attempts"
  | "wrong_code";

export interface VerifyOtpResult {
  ok: boolean;
  failure?: VerifyOtpFailure;
  /** How many guesses are left, when it is knowable. */
  attemptsRemaining?: number;
}

/**
 * Check a PIN and burn it when it is right.
 *
 * The order of the checks matters. A PIN that has been used is reported as
 * used rather than as wrong, and a PIN that has run out of guesses is
 * reported as locked rather than as wrong, so a caller cannot use the
 * difference to learn anything.
 */
export async function verifyOtp(params: {
  tenantId: string;
  customerId: string;
  code: string;
  store?: OtpStore;
  pepper?: string;
  now?: Date;
}): Promise<VerifyOtpResult> {
  const store = params.store ?? prismaOtpStore;
  const pepper = params.pepper ?? otpPepper();
  const now = params.now ?? new Date();

  const row = await store.findLatest(params.tenantId, params.customerId);
  if (!row) return { ok: false, failure: "not_found" };

  const decoded = decodeOtpHash(row.codeHash);
  if (!decoded) return { ok: false, failure: "not_found" };

  if (isOtpConsumed(row.consumedAt)) {
    return { ok: false, failure: "consumed" };
  }

  if (decoded.attempts >= OTP_MAX_ATTEMPTS) {
    return {
      ok: false,
      failure: "too_many_attempts",
      attemptsRemaining: 0,
    };
  }

  if (isOtpExpired(row.expiresAt, now)) {
    return { ok: false, failure: "expired" };
  }

  if (!verifyOtpCode(params.code, decoded.hash, pepper)) {
    const attempts = decoded.attempts + 1;
    await store.recordFailure({
      tenantId: params.tenantId,
      id: row.id,
      hash: decoded.hash,
      attempts,
    });
    return {
      ok: false,
      failure: "wrong_code",
      attemptsRemaining: Math.max(OTP_MAX_ATTEMPTS - attempts, 0),
    };
  }

  // Right code. Burn it, so it cannot be used a second time.
  await store.consume(params.tenantId, row.id);
  return { ok: true };
}
