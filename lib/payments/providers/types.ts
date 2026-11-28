/**
 * The shape every payment provider has to have.
 *
 * WHY THIS EXISTS
 * ---------------
 * The platform grew up with one provider: M-Pesa, through Daraja. That code
 * knew things a payment provider does not have to know — the short code, the
 * consumer key, the passkey, the shape of an STK callback, the paybill
 * validation contract.
 *
 * An ISP in Kenya does not only take M-Pesa. A large share of them take
 * Airtel Money, and the ones who do need the customer to be able to pay
 * from either wallet. So the platform has to be able to ask more than one
 * provider for money and to settle what comes back.
 *
 * WHAT IS SHARED AND WHAT IS NOT
 * ------------------------------
 * Three things are the same whichever provider is in play:
 *
 *   1. Asking a customer to pay, on their handset. The customer approves
 *      with their PIN and the money moves.
 *   2. Asking afterwards whether the money actually moved. This is the one
 *      that matters, and it is why the interface has it at all.
 *   3. Settling: the money to the ledger, the payment to the bills, the
 *      service back on. That is the platform's own code and it does not care
 *      who the money came from.
 *
 * What is NOT shared is how a provider's callback is shaped and how it is
 * authenticated. M-Pesa's callback is a Daraja document with a result code
 * and a merchant request id. Airtel's is a transaction object with a status
 * code and a signature. Each provider gets its own route, and each route
 * ends in the same settlement.
 */

/**
 * Where a provider says a transaction got to.
 *
 * "pending" is a real state and not a failure to classify: the customer
 * has been asked and has not yet answered. It is the state a provider sits
 * in while a USSD prompt is on a handset, and it is why the enquiry exists.
 */
export type TransactionStatus = "success" | "failed" | "pending" | "unknown";

export interface PushPaymentRequest {
  /**
   * The customer to charge, in any format the provider accepts.
   *
   * The platform stores E.164 (`2547...`), and each provider normalises to
   * whatever it wants.
   */
  phone: string;
  /** The amount, in minor units. Never a float. */
  amountMinor: bigint;
  /**
   * What the customer sees on their handset.
   *
   * For M-Pesa this is the account number they typed; for Airtel it is the
   * reference on the prompt. It is the one string the customer reads, so it
   * says what the money is for and not what it is called internally.
   */
  reference: string;
  /**
   * Our own id for this attempt.
   *
   * It has to be unique per provider, and it is the key an enquiry is made
   * against — so it must be the id the platform already stored on the
   * payment, not one invented at the last moment.
   */
  transactionId: string;
  /** Where the provider posts the result. */
  callbackUrl: string;
}

export interface PushPaymentResult {
  /**
   * The provider's id for the attempt.
   *
   * For M-Pesa that is the checkout request id; for Airtel it is the
   * transaction id we supplied. Either way it is what an enquiry is made
   * against.
   */
  transactionId: string;
  /**
   * Did the provider accept the request?
   *
   * False means the provider refused it outright — a wrong credential, a
   * closed account, a limit. The request is over and no money will move.
   */
  accepted: boolean;
  /** The provider's own words, for the operator and the log. */
  message: string;
}

export interface ConfirmResult {
  status: TransactionStatus;
  /** The provider's words. */
  message: string;
  /**
   * The receipt number — the thing the customer sees on their statement.
   *
   * Null when the provider has not issued one yet, which is the normal
   * state of a transaction that is still in progress.
   */
  receipt: string | null;
}

/**
 * What the platform knows about an operator's provider credentials.
 *
 * The fields are the union of what M-Pesa and Airtel need, and each
 * provider reads only its own. A provider that has nothing here is not
 * configured and says so, rather than failing later with a confusing
 * error.
 */
export interface ProviderTenant {
  // M-Pesa
  mpesaEnvironment: string;
  mpesaShortCode: string | null;
  mpesaConsumerKey: string | null;
  mpesaConsumerSecret: string | null;
  mpesaPasskey: string | null;

  // Airtel Money
  airtelEnvironment: string;
  airtelClientId: string | null;
  airtelClientSecret: string | null;
  /**
   * The secret used to check a callback's signature.
   *
   * Airtel can be configured to sign its callbacks with an HMAC-SHA256 over
   * the body. When the operator sets this, a callback that does not carry
   * a matching signature is refused — because a callback is a request to
   * credit money, and an unsigned one is a stranger's word for it.
   */
  airtelCallbackSecret: string | null;
}

export interface PaymentProvider {
  /** The name recorded on the payment: "mpesa", "airtel". */
  readonly name: string;
  /** Does this operator have the credentials this provider needs? */
  isConfigured(tenant: ProviderTenant): boolean;
  /** Ask the customer to pay, on their handset. */
  pushPayment(
    tenant: ProviderTenant,
    request: PushPaymentRequest,
  ): Promise<PushPaymentResult>;
  /**
   * The authoritative state of a transaction.
   *
   * This is the method that earns its place. A provider's callback is a
   * notification, and a notification can arrive late, can be a snapshot
   * rather than a verdict, and can be forged. The enquiry is what the
   * provider says when asked directly, and it is what the platform credits
   * against.
   */
  confirmTransaction(
    tenant: ProviderTenant,
    transactionId: string,
  ): Promise<ConfirmResult>;
}

/**
 * Whole shillings, from minor units.
 *
 * Airtel collects in whole shillings. A payment of KES 250.50 is not
 * collectible, and rounding it silently is worse than refusing it, so the
 * conversion is explicit and the caller decides what to do about a
 * remainder.
 */
export function wholeShillings(amountMinor: bigint): number {
  return Number(amountMinor / 100n);
}
