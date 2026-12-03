/**
 * Secret encryption at rest.
 *
 * Why this exists: the platform holds credentials that must never sit in the
 * database in the clear — the RouterOS password for a customer's router, the
 * shared secret between that router and the RADIUS server. A stolen backup,
 * a database dump, or a curious operator with psql must not hand over the
 * keys to every customer's network.
 *
 * The scheme is AES-256-GCM. GCM is authenticated, which matters here for a
 * reason beyond tampering detection: the ciphertext is bound to the row it
 * belongs to. A secret encrypted for one tenant cannot be moved to another
 * tenant's row and decrypted there — the additional authenticated data
 * covers it, and the decryption fails loudly instead of returning garbage.
 * Without that, a compromised account could copy one customer's stored
 * password over another customer's router.
 *
 * The key comes from APP_ENCRYPTION_KEY, which the diagnostic endpoint
 * already treats as required. A passphrase is stretched with scrypt and a
 * per-ciphertext random salt, so a weak environment value is still expensive
 * to attack. A 32-byte hex key is already strong random material and is
 * used directly, which keeps a busy dashboard from paying the KDF cost on
 * every decrypt.
 *
 * The stored form is self-describing:
 *
 *   enc:v1:<salt>:<iv>:<tag>:<ciphertext>
 *
 * The version is in the string because the encoding will change eventually —
 * a key rotation, or a move to a different cipher — and a stored value has
 * to remain readable across that change. Decrypting a value whose version
 * is not known must fail, not guess.
 */

import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  scryptSync,
} from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const VERSION = "v1";
const PREFIX = "enc";
const IV_BYTES = 12;
const SALT_BYTES = 16;
const KEY_BYTES = 32;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;

/** A 32-byte key in hex is already strong material and needs no stretching. */
const HEX_KEY = /^[0-9a-f]{64}$/i;

/**
 * A secret could not be encrypted or decrypted.
 *
 * This is deliberately its own error type. "Wrong key", "tampered
 * ciphertext", "value moved to another row" and "old format" are different
 * faults with different fixes, and an operator reading a log needs to be
 * able to tell them apart.
 */
export class SecretCryptoError extends Error {
  constructor(
    message: string,
    public readonly detail?: string,
  ) {
    super(message);
    this.name = "SecretCryptoError";
  }
}

export interface SecretCryptoOptions {
  /**
   * Bound to the ciphertext as additional authenticated data. Use something
   * that identifies the row — the tenant id and the column name — so a
   * ciphertext cannot be replayed into a different row.
   */
  context?: string;
  /** Defaults to process.env. Injected in tests. */
  env?: { [key: string]: string | undefined };
}

/** The key, or a clear reason there isn't one. */
function requireKey(env: SecretCryptoOptions["env"]): string {
  const source = env ?? process.env;
  const key = source.APP_ENCRYPTION_KEY;
  if (typeof key !== "string" || key.trim().length === 0) {
    throw new SecretCryptoError(
      "APP_ENCRYPTION_KEY is not set, so the secret cannot be encrypted. " +
        "Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"",
    );
  }
  return key.trim();
}

/**
 * The encryption key.
 *
 * A hex key is used as-is. A passphrase is stretched with scrypt over the
 * salt that is stored alongside the ciphertext, so the same passphrase
 * produces a different key for every value — one stolen ciphertext does not
 * give an attacker the key for the next one.
 */
function deriveKey(secret: string, salt: Buffer): Buffer {
  if (HEX_KEY.test(secret)) return Buffer.from(secret, "hex");
  return scryptSync(secret, salt, KEY_BYTES, SCRYPT_PARAMS);
}

function b64(bytes: Buffer): string {
  return bytes.toString("base64url");
}

/**
 * Is this a value this module produced?
 *
 * Used to tell an encrypted value from a plaintext one when a column is
 * being migrated, and to refuse to treat a plaintext secret as if it were
 * protected.
 */
export function isEncryptedSecret(value: unknown): boolean {
  return typeof value === "string" && value.startsWith(`${PREFIX}:${VERSION}:`);
}

/**
 * Encrypt a secret for storage.
 *
 * The plaintext never leaves this function. The returned string is safe to
 * put in a column and safe to log — it carries no part of the secret.
 */
export function encryptSecret(
  plaintext: string,
  options: SecretCryptoOptions = {},
): string {
  const key = requireKey(options.env);
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);

  const cipher = createCipheriv(ALGORITHM, deriveKey(key, salt), iv);
  if (options.context) {
    cipher.setAAD(Buffer.from(options.context, "utf8"));
  }

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);

  return [
    PREFIX,
    VERSION,
    b64(salt),
    b64(iv),
    b64(cipher.getAuthTag()),
    b64(ciphertext),
  ].join(":");
}

/**
 * Decrypt a stored secret.
 *
 * Fails loudly, and says why, because "decryption failed" has three very
 * different causes: the key changed, the value was tampered with, or the
 * value was moved to a row it does not belong to. The third is the one an
 * operator most needs to notice.
 */
export function decryptSecret(
  stored: string,
  options: SecretCryptoOptions = {},
): string {
  if (!isEncryptedSecret(stored)) {
    throw new SecretCryptoError(
      "The stored value is not an encrypted secret. It was either never " +
        "encrypted, or it was written by a version of the platform this " +
        "build cannot read.",
      stored.slice(0, 32),
    );
  }

  const parts = stored.split(":");
  if (parts.length !== 6) {
    throw new SecretCryptoError("The stored secret is malformed.");
  }

  const key = requireKey(options.env);
  const [, version, saltB64, ivB64, tagB64, ciphertextB64] = parts as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];

  if (version !== VERSION) {
    throw new SecretCryptoError(
      `The stored secret uses format "${version}", and this build reads "${VERSION}".`,
    );
  }

  try {
    const decipher = createDecipheriv(
      ALGORITHM,
      deriveKey(key, Buffer.from(saltB64, "base64url")),
      Buffer.from(ivB64, "base64url"),
    );
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    if (options.context) {
      decipher.setAAD(Buffer.from(options.context, "utf8"));
    }

    return Buffer.concat([
      decipher.update(Buffer.from(ciphertextB64, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch (err) {
    throw new SecretCryptoError(
      "The stored secret could not be decrypted. Either APP_ENCRYPTION_KEY " +
        "changed since it was stored, the value was altered, or it was " +
        "moved to a row it does not belong to.",
      err instanceof Error ? err.message : String(err),
    );
  }
}

/**
 * The context a secret is bound to.
 *
 * Built from the tenant and the column so that a value copied from one
 * tenant's row into another tenant's row fails to decrypt.
 */
export function secretContext(tenantId: string, field: string): string {
  return `${tenantId}:${field}`;
}


/**
 * Deterministic, keyed lookup hash for bearer secrets that must be searchable
 * without storing their plaintext. The derived HMAC key is domain-separated
 * from the AES-GCM encryption key and the caller's context binds the hash to
 * its tenant and field.
 */
export function hashSecret(
  plaintext: string,
  options: SecretCryptoOptions = {},
): string {
  const master = deriveKey(
    requireKey(options.env),
    Buffer.from("tenvik-deterministic-hash-v1", "utf8"),
  );
  const key = createHmac("sha256", master)
    .update("tenvik:hmac-subkey:v1", "utf8")
    .digest();
  const hmac = createHmac("sha256", key);
  if (options.context) {
    hmac.update(options.context, "utf8").update("\\0", "utf8");
  }
  return hmac.update(plaintext, "utf8").digest("hex");
}
