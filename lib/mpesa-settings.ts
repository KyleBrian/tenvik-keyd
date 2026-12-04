/**
 * The operator's M-Pesa account.
 *
 * WHERE THE CREDENTIALS LIVE
 *
 * The payment code reads the Daraja credentials off the tenant row —
 * `mpesaConsumerKey`, `mpesaConsumerSecret`, `mpesaShortCode`,
 * `mpesaPasskey`, `mpesaEnvironment`. Those columns are the ones the
 * existing code and the existing endpoints already understand, and the
 * consumer secret and the passkey on them are encrypted.
 *
 * The fields Daraja asks for but the tenant row has no column for — the
 * account type, the store short code, the store till number, the initiator
 * username and password, the nominated phone number, the API version — live
 * in the `mpesa` settings section, which is a JSON document on the same
 * tenant.
 *
 * The initiator password is a secret, so it is encrypted before it goes
 * into that document. The document is a settings section, not a credential
 * store, so this module encrypts and decrypts it explicitly rather than
 * relying on the column-level writer in lib/credentials.ts.
 *
 * ONE PAYBILL, NOT TWO
 *
 * The operator asked for one paybill to serve both the hotspot products and
 * the fixed products, and that is what this module does: the hotspot and
 * the fixed side read the same number. `mpesaShortCode` IS that number —
 * Safaricom calls it a paybill number when the account is a paybill and a
 * till number when the account is a till, and Daraja sends it as
 * `BusinessShortCode` either way.
 */

import { readSettings, saveSettings } from "@/lib/settings";
import { encryptSecret, decryptSecret, secretContext } from "@/lib/crypto";
import { withTenant } from "@/lib/db";
import { isLegacyPlaintext, readCredential } from "@/lib/credentials";

/** The settings section this module owns. */
const SECTION = "mpesa" as const;

export interface MpesaSettingsView {
  environment: string;
  accountType: "paybill" | "till";
  /** The number customers pay to. One number serves hotspot and fixed. */
  paybill: string;
  headOfficeShortCode: string;
  storeShortCode: string;
  storeTillNumber: string;
  consumerKey: string;
  /** Whether a consumer secret is stored. The value is never returned. */
  hasConsumerSecret: boolean;
  /** Whether a passkey is stored. The value is never returned. */
  hasPasskey: boolean;
  initiatorUsername: string;
  /** Whether an initiator password is stored. The value is never returned. */
  hasInitiatorPassword: boolean;
  /** Whether the stored initiator password is still legacy plaintext. */
  initiatorPasswordInTheClear: boolean;
  nominatedPhoneNumber: string;
  apiVersion: string;
  autoRegisterCallback: boolean;
}

/**
 * The M-Pesa account, as the settings page shows it.
 *
 * Secrets come back as booleans. The operator needs to know a secret is
 * set; they never need to read it back, and an endpoint that returns one
 * is an endpoint that leaks one.
 */
export async function readMpesaSettings(
  tenantId: string,
): Promise<MpesaSettingsView> {
  const [section, tenant] = await Promise.all([
    readSettings(tenantId, SECTION),
    withTenant(tenantId, (tx) =>
      tx.tenant.findUnique({
        where: { id: tenantId },
        select: {
          mpesaEnvironment: true,
          mpesaShortCode: true,
          mpesaConsumerKey: true,
          mpesaConsumerSecret: true,
          mpesaPasskey: true,
        },
      }),
    ),
  ]);

  const doc = section as unknown as Record<string, unknown>;
  const stored = (doc.initiatorPassword as string | undefined) ?? "";

  return {
    environment: tenant?.mpesaEnvironment ?? String(doc.environment ?? "sandbox"),
    accountType: (doc.accountType as "paybill" | "till") ?? "paybill",
    paybill: tenant?.mpesaShortCode ?? String(doc.paybill ?? ""),
    headOfficeShortCode: String(doc.headOfficeShortCode ?? ""),
    storeShortCode: String(doc.storeShortCode ?? ""),
    storeTillNumber: String(doc.storeTillNumber ?? ""),
    consumerKey: tenant?.mpesaConsumerKey ?? String(doc.consumerKey ?? ""),
    hasConsumerSecret: Boolean(tenant?.mpesaConsumerSecret),
    hasPasskey: Boolean(tenant?.mpesaPasskey),
    initiatorUsername: String(doc.initiatorUsername ?? ""),
    hasInitiatorPassword: stored.length > 0,
    initiatorPasswordInTheClear: isLegacyPlaintext(stored),
    nominatedPhoneNumber: String(doc.nominatedPhoneNumber ?? ""),
    apiVersion: String(doc.apiVersion ?? "v2"),
    autoRegisterCallback: doc.autoRegisterCallback !== false,
  };
}

/**
 * Save the M-Pesa account.
 *
 * The credentials go onto the tenant row, where the payment code reads
 * them. The rest goes into the settings document.
 *
 * A BLANK SECRET MEANS "LEAVE IT ALONE".
 *
 * An operator who re-types a secret wrongly breaks their payments, and a
 * form that shows eight dots cannot be checked. So a blank field means the
 * stored secret is kept, and only a non-empty value replaces it.
 *
 * A blank PAYBILL OR CONSUMER KEY CLEARS IT, because those are not
 * secrets. An operator who removes their paybill wants it gone, and a
 * form that refuses to clear a field is a form that lies about its state.
 */
export async function saveMpesaSettings(
  tenantId: string,
  values: {
    environment?: string;
    accountType?: string;
    paybill?: string;
    headOfficeShortCode?: string;
    storeShortCode?: string;
    storeTillNumber?: string;
    consumerKey?: string;
    consumerSecret?: string;
    passkey?: string;
    initiatorUsername?: string;
    initiatorPassword?: string;
    nominatedPhoneNumber?: string;
    apiVersion?: string;
    autoRegisterCallback?: boolean;
  },
): Promise<void> {
  const env = values.environment === "production" ? "production" : "sandbox";
  const accountType = values.accountType === "till" ? "till" : "paybill";
  const paybill = (values.paybill ?? "").trim();
  const consumerKey = (values.consumerKey ?? "").trim();
  const consumerSecret = (values.consumerSecret ?? "").trim();
  const passkey = (values.passkey ?? "").trim();
  const initiatorPassword = (values.initiatorPassword ?? "").trim();

  await withTenant(tenantId, async (tx) => {
    const existing = await tx.tenant.findUnique({
      where: { id: tenantId },
      select: { mpesaConsumerSecret: true, mpesaPasskey: true },
    });

    const data: Record<string, unknown> = {
      mpesaEnvironment: env,
      mpesaShortCode: paybill.length > 0 ? paybill : null,
      mpesaConsumerKey: consumerKey.length > 0 ? consumerKey : null,
    };

    if (consumerSecret.length > 0) {
      data.mpesaConsumerSecret = encryptSecret(consumerSecret, {
        context: secretContext(tenantId, "mpesa_consumer_secret"),
      });
    } else if (existing) {
      data.mpesaConsumerSecret = existing.mpesaConsumerSecret;
    }

    if (passkey.length > 0) {
      data.mpesaPasskey = encryptSecret(passkey, {
        context: secretContext(tenantId, "mpesa_passkey"),
      });
    } else if (existing) {
      data.mpesaPasskey = existing.mpesaPasskey;
    }

    await tx.tenant.update({ where: { id: tenantId }, data });
  });

  const doc: Record<string, unknown> = {
    environment: env,
    accountType,
    paybill,
    headOfficeShortCode: (values.headOfficeShortCode ?? "").trim(),
    storeShortCode: (values.storeShortCode ?? "").trim(),
    storeTillNumber: (values.storeTillNumber ?? "").trim(),
    consumerKey,
    initiatorUsername: (values.initiatorUsername ?? "").trim(),
    nominatedPhoneNumber: (values.nominatedPhoneNumber ?? "").trim(),
    apiVersion: values.apiVersion === "v1" ? "v1" : "v2",
    autoRegisterCallback: values.autoRegisterCallback !== false,
  };

  if (initiatorPassword.length > 0) {
    doc.initiatorPassword = encryptSecret(initiatorPassword, {
      context: secretContext(tenantId, "mpesa_initiator_password"),
    });
  }

  await saveSettings(tenantId, SECTION, doc);
}

/**
 * The decrypted initiator password, for the code that signs an STK push.
 *
 * Returns null when there is none. The value is used and dropped — it is
 * never returned by an endpoint.
 */
export async function readInitiatorPassword(
  tenantId: string,
): Promise<string | null> {
  const section = await readSettings(tenantId, SECTION);
  const stored = (section as unknown as Record<string, unknown>)
    .initiatorPassword;
  if (typeof stored !== "string" || stored.length === 0) return null;

  try {
    // Existing deployments may still have a plaintext value from before
    // encrypted settings writes existed. Keep it usable while the settings
    // page flags it for re-save/backfill.
    return readCredential(tenantId, "mpesa_initiator_password", stored);
  } catch {
    // The key changed, or the value was moved. Either way the platform
    // cannot use it, and it says so rather than sending a wrong password.
    return null;
  }
}

/**
 * The consumer secret, decrypted.
 *
 * The payment code needs it. It is read through the credential reader so
 * a legacy plaintext value still works.
 */
export async function readConsumerSecret(
  tenantId: string,
  stored: string | null | undefined,
): Promise<string | null> {
  try {
    return readCredential(tenantId, "mpesa_consumer_secret", stored);
  } catch {
    return null;
  }
}
