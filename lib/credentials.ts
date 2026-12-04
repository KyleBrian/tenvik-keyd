/**
 * The one place a credential is written to the database.
 *
 * WHY THIS MODULE EXISTS
 *
 * Several parts of the platform need the same thing: writers for M-Pesa and
 * Airtel payment credentials, and writers for the subscriber/network
 * credentials that FreeRADIUS and RouterOS need. They are all "take a secret an operator
 * typed, encrypt it with APP_ENCRYPTION_KEY, bind it to the tenant and the
 * column, and store it" — and both were blocked on the same missing
 * primitive.
 *
 * Doing that in two places is how the two places drift apart: one of them
 * binds the ciphertext to the tenant and the other does not, and the second
 * one is the one that leaks.
 *
 * THE RULE
 *
 * A credential is write-only. It goes in, it is encrypted, and it never
 * comes back out through an endpoint. What an endpoint may return is
 * whether a credential is configured, and whether it is stored in a way that
 * still needs attention.
 */

import {
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
  secretContext,
} from "@/lib/crypto";

/**
 * The credential fields this module knows how to handle.
 *
 * These are credential field names and are part of the binding: the
 * ciphertext is authenticated against `<tenant>:<field>`, so a value moved
 * between fields or tenants fails to decrypt instead of returning the wrong
 * secret. Most fields map to columns; the M-Pesa initiator password lives in
 * the tenant's settings JSON document.
 */
export type CredentialField =
  | "mpesa_consumer_secret"
  | "mpesa_passkey"
  | "mpesa_initiator_password"
  | "airtel_client_secret"
  | "airtel_callback_secret"
  | "router_password"
  | "radius_secret"
  | "radius_password"
  | "radius_database_url"
  | "snmp_community"
  | "voucher_code";

/**
 * Encrypt a credential for storage.
 *
 * An empty value is not a credential. Storing one would make the platform
 * report "configured" for something that is not there, and the difference
 * between "no secret" and "an empty secret" is exactly the kind of thing
 * that only shows up during an outage.
 */
export function encryptCredential(
  tenantId: string,
  field: CredentialField,
  plaintext: string | null | undefined,
): string | null {
  if (plaintext === null || plaintext === undefined) return null;
  const value = plaintext.trim();
  if (value.length === 0) return null;

  return encryptSecret(value, {
    context: secretContext(tenantId, field),
  });
}

/**
 * Read a stored credential.
 *
 * A value that was stored by this module is encrypted, and decrypting it
 * fails loudly if the key changed or the value was moved.
 *
 * A value that was NOT stored by this module is a legacy plaintext
 * credential — one an operator typed straight into the database, because
 * until now there was no writer and no way to do anything else. Those are
 * returned as they are, so an existing deployment keeps taking payments
 * while it is migrated. `npm run db:encrypt-secrets` moves them across.
 *
 * The legacy path is a compatibility measure, not a permanent state. The
 * settings page says which credentials are still in the clear.
 */
export function readCredential(
  tenantId: string,
  field: CredentialField,
  stored: string | null | undefined,
): string | null {
  if (stored === null || stored === undefined) return null;
  const value = stored.trim();
  if (value.length === 0) return null;

  if (isEncryptedSecret(value)) {
    return decryptSecret(value, {
      context: secretContext(tenantId, field),
    });
  }

  return value;
}

/**
 * Is this stored value still in the clear?
 *
 * Used by the endpoints that report readiness, so the operator is told the
 * truth about their own deployment rather than being shown a green tick
 * over a plaintext credential.
 */
export function isLegacyPlaintext(
  stored: string | null | undefined,
): boolean {
  if (stored === null || stored === undefined) return false;
  const value = stored.trim();
  if (value.length === 0) return false;
  return !isEncryptedSecret(value);
}
