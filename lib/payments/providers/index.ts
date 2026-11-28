/**
 * The provider registry.
 *
 * One place that knows which providers exist, and one place that turns a
 * tenant's row into the credentials a provider needs.
 */

import { readCredential } from "@/lib/credentials";
import { airtelProvider } from "./airtel";
import { mpesaProvider } from "./mpesa";
import type { PaymentProvider, ProviderTenant } from "./types";

export * from "./types";
export {
  airtelProvider,
  verifyAirtelCallback,
  airtelStatus,
  toNationalMsisdn,
  type AirtelCallback,
} from "./airtel";
export { mpesaProvider, mpesaStatus } from "./mpesa";

/**
 * Every provider the platform knows.
 *
 * The order is the order they are offered in the console: M-Pesa first,
 * because it is what most Kenyan operators take, and Airtel second.
 */
export const PROVIDERS: PaymentProvider[] = [mpesaProvider, airtelProvider];

export function providerByName(name: string): PaymentProvider | null {
  return PROVIDERS.find((p) => p.name === name) ?? null;
}

/**
 * The provider fields on a tenant row, with the secrets DECRYPTED.
 *
 * The credentials are stored encrypted at rest, so a provider cannot be
 * handed the stored value — it would be handed ciphertext and would fail
 * at the provider with a message that says nothing about the cause.
 *
 * Every caller that talks to a provider goes through here, so there is one
 * place that knows the stored value is not the credential.
 */
export function tenantProviderFields(
  tenantId: string,
  tenant: {
  mpesaEnvironment: string;
  mpesaShortCode: string | null;
  mpesaConsumerKey: string | null;
  mpesaConsumerSecret: string | null;
  mpesaPasskey: string | null;
  airtelEnvironment: string;
  airtelClientId: string | null;
  airtelClientSecret: string | null;
  airtelCallbackSecret: string | null;
}): ProviderTenant {
  return {
    mpesaEnvironment: tenant.mpesaEnvironment,
    mpesaShortCode: tenant.mpesaShortCode,
    mpesaConsumerKey: tenant.mpesaConsumerKey,
    mpesaConsumerSecret: readCredential(
      tenantId,
      "mpesa_consumer_secret",
      tenant.mpesaConsumerSecret,
    ),
    mpesaPasskey: readCredential(
      tenantId,
      "mpesa_passkey",
      tenant.mpesaPasskey,
    ),
    airtelEnvironment: tenant.airtelEnvironment,
    airtelClientId: tenant.airtelClientId,
    airtelClientSecret: readCredential(
      tenantId,
      "airtel_client_secret",
      tenant.airtelClientSecret,
    ),
    airtelCallbackSecret: readCredential(
      tenantId,
      "airtel_callback_secret",
      tenant.airtelCallbackSecret,
    ),
  };
}
