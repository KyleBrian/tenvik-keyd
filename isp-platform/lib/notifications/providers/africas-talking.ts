/**
 * Africa's Talking provider.
 *
 * Sends SMS and WhatsApp through Africa's Talking. The provider answers one
 * question — how does a message reach a handset — and answers nothing else.
 * Which message goes out, and when, is the dispatcher's business.
 *
 * The contract below was read off the current official SDKs and the live API
 * hosts rather than written from memory; see deliverable.md for the sources.
 *
 *   SMS       POST https://api.africastalking.com/version1/messaging
 *             headers  apiKey, Accept: application/json,
 *                      Content-Type: application/x-www-form-urlencoded
 *             body     username, to (E.164), message, from (optional),
 *                      bulkSMSMode=1
 *             success  201 { SMSMessageData: { Recipients: [ { statusCode,
 *                      status, messageId, number, cost } ] } }
 *             failure  a Recipients entry with statusCode >= 400
 *                      (403 invalid number, 402 sender id, 406 blocked)
 *
 *   WhatsApp  POST https://chat.africastalking.com/whatsapp/message/send
 *             headers  apiKey, Accept: application/json,
 *                      Content-Type: application/json
 *             body     { username, waNumber, phoneNumber, body: { message } }
 *             success  200 { status: "Success", messageId, phoneNumber }
 *
 * Credentials come from the environment and are never written to a log, a
 * file, or a test fixture. The HTTP call itself sits behind a transport
 * seam, so the whole provider can be exercised without a network.
 */

import type {
  NotificationRequest,
  NotificationSendResult,
  NotificationSender,
} from "../types";

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export type AfricasTalkingEnvironment = "production" | "sandbox";

export interface AfricasTalkingConfig {
  /** The app's API key. From the environment, never from code. */
  apiKey: string;
  /** The app's username on Africa's Talking. */
  username: string;
  /** Alphanumeric sender id for SMS. Optional: the sandbox does not use one. */
  senderId?: string;
  /** The WhatsApp Business number messages are sent from. */
  waNumber?: string;
  environment: AfricasTalkingEnvironment;
  /** Overrides the SMS endpoint. Used by tests and by self-hosted gateways. */
  smsUrl?: string;
  /** Overrides the WhatsApp endpoint. */
  whatsappUrl?: string;
  /** How long a single HTTP call may take. */
  timeoutMs: number;
}

const PRODUCTION_SMS_URL = "https://api.africastalking.com/version1/messaging";
const SANDBOX_SMS_URL = "https://api.sandbox.africastalking.com/version1/messaging";
const PRODUCTION_WHATSAPP_URL = "https://chat.africastalking.com/whatsapp/message/send";
const SANDBOX_WHATSAPP_URL = "https://chat.sandbox.africastalking.com/whatsapp/message/send";

const DEFAULT_TIMEOUT_MS = 15_000;

/** The environment variable names, in one place, so they are easy to find. */
export const ENV_API_KEY = "AFRICASTALKING_API_KEY";
export const ENV_USERNAME = "AFRICASTALKING_USERNAME";
export const ENV_SENDER_ID = "AFRICASTALKING_SENDER_ID";
export const ENV_WA_NUMBER = "AFRICASTALKING_WA_NUMBER";
export const ENV_ENVIRONMENT = "AFRICASTALKING_ENVIRONMENT";
export const ENV_SMS_URL = "AFRICASTALKING_SMS_URL";
export const ENV_WHATSAPP_URL = "AFRICASTALKING_WHATSAPP_URL";
export const ENV_TIMEOUT_MS = "AFRICASTALKING_TIMEOUT_MS";

/**
 * Read the configuration from the environment.
 *
 * A missing API key or username is an error, not a default: sending with an
 * empty key would produce a provider error that looks like a network fault,
 * and the operator would go looking in the wrong place.
 */
export function configFromEnv(
  env: Record<string, string | undefined> = process.env,
): AfricasTalkingConfig {
  const apiKey = env[ENV_API_KEY]?.trim();
  const username = env[ENV_USERNAME]?.trim();

  if (!apiKey || !username) {
    throw new Error(
      `Africa's Talking is not configured. Set ${ENV_API_KEY} and ${ENV_USERNAME} in the environment.`,
    );
  }

  const environment: AfricasTalkingEnvironment =
    (env[ENV_ENVIRONMENT] ?? "").trim().toLowerCase() === "sandbox"
      ? "sandbox"
      : "production";

  const timeout = Number.parseInt(env[ENV_TIMEOUT_MS] ?? "", 10);

  return {
    apiKey,
    username,
    senderId: env[ENV_SENDER_ID]?.trim() || undefined,
    waNumber: env[ENV_WA_NUMBER]?.trim() || undefined,
    environment,
    smsUrl: env[ENV_SMS_URL]?.trim() || undefined,
    whatsappUrl: env[ENV_WHATSAPP_URL]?.trim() || undefined,
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_TIMEOUT_MS,
  };
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

export interface TransportRequest {
  url: string;
  method: "POST";
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
}

export interface TransportResponse {
  status: number;
  body: string;
}

/**
 * The seam every HTTP call goes through.
 *
 * The test suite has no network, so the provider is exercised against a fake
 * that records the request and returns a canned response.
 */
export type HttpTransport = (
  request: TransportRequest,
) => Promise<TransportResponse>;

/** The real transport: `fetch`, with a timeout. */
export function createFetchTransport(): HttpTransport {
  return async (request) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs);

    try {
      const response = await fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.body,
        signal: controller.signal,
        cache: "no-store",
      });

      return { status: response.status, body: await response.text() };
    } finally {
      clearTimeout(timer);
    }
  };
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * A failure reported by the provider.
 *
 * The message is what the operator reads in the notification log, so it
 * carries the provider's own wording and code where there is one. The API
 * key is never part of it.
 */
export class NotificationProviderError extends Error {
  readonly provider = "africastalking";
  /** The HTTP status, when the failure was an HTTP failure. */
  readonly status?: number;
  /** The provider's own code, e.g. 403 for an invalid phone number. */
  readonly code?: string;

  constructor(
    message: string,
    options: { status?: number; code?: string; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "NotificationProviderError";
    this.status = options.status;
    this.code = options.code;
  }
}

// ---------------------------------------------------------------------------
// Sender
// ---------------------------------------------------------------------------

export class AfricasTalkingSender implements NotificationSender {
  private readonly config: AfricasTalkingConfig;
  private readonly transport: HttpTransport;

  constructor(config: AfricasTalkingConfig, transport?: HttpTransport) {
    this.config = config;
    this.transport = transport ?? createFetchTransport();
  }

  /** The endpoint an SMS goes to. */
  get smsUrl(): string {
    return (
      this.config.smsUrl ??
      (this.config.environment === "sandbox"
        ? SANDBOX_SMS_URL
        : PRODUCTION_SMS_URL)
    );
  }

  /** The endpoint a WhatsApp message goes to. */
  get whatsappUrl(): string {
    return (
      this.config.whatsappUrl ??
      (this.config.environment === "sandbox"
        ? SANDBOX_WHATSAPP_URL
        : PRODUCTION_WHATSAPP_URL)
    );
  }

  async send(request: NotificationRequest): Promise<NotificationSendResult> {
    switch (request.channel) {
      case "sms":
        return this.sendSms(request);
      case "whatsapp":
        return this.sendWhatsApp(request);
      default:
        throw new NotificationProviderError(
          `Africa's Talking cannot send on channel "${String(request.channel)}".`,
        );
    }
  }

  /**
   * Send an SMS.
   *
   * The phone number is normalised to E.164 because Africa's Talking rejects
   * a local Kenyan number: the country code is part of the address, not an
   * inference the provider makes.
   */
  private async sendSms(
    request: NotificationRequest,
  ): Promise<NotificationSendResult> {
    const to = toE164(request.recipient);

    const form = new URLSearchParams({
      username: this.config.username,
      to,
      message: request.body,
      bulkSMSMode: "1",
    });

    if (this.config.senderId) {
      form.set("from", this.config.senderId);
    }

    const response = await this.transport({
      url: this.smsUrl,
      method: "POST",
      headers: {
        apiKey: this.config.apiKey,
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
      timeoutMs: this.config.timeoutMs,
    });

    const parsed = parseJson<SmsResponse>(response.body);

    if (response.status < 200 || response.status >= 300) {
      throw new NotificationProviderError(
        `Africa's Talking rejected the SMS with HTTP ${response.status}: ${errorText(parsed, response.body)}`,
        { status: response.status },
      );
    }

    const recipients = parsed?.SMSMessageData?.Recipients;
    if (!Array.isArray(recipients) || recipients.length === 0) {
      throw new NotificationProviderError(
        `Africa's Talking accepted the SMS but returned no recipient record: ${truncate(response.body)}`,
        { status: response.status },
      );
    }

    const recipient = recipients[0]!;
    const statusCode = Number(recipient.statusCode);
    if (Number.isFinite(statusCode) && statusCode >= 400) {
      // The provider accepted the HTTP call but refused the message. The
      // customer never gets it, and the operator has to know which fault it
      // was: a mistyped number, an unapproved sender id, or a handset that
      // has blocked the sender.
      throw new NotificationProviderError(
        `Africa's Talking refused the SMS to ${recipient.number ?? to}: ${recipient.status ?? `status ${statusCode}`} (${statusCode})`,
        { status: response.status, code: String(statusCode) },
      );
    }

    return {
      // The provider's own id, so a delivery receipt can be matched later.
      providerRef: recipient.messageId ?? `africastalking-${statusCode || 0}`,
      // 102 means the provider took the message and will send it itself.
      // That is still a success from the platform's point of view: the
      // message is the provider's now, and re-sending it would double-bill
      // the customer.
      status: statusCode === 102 ? "queued" : "sent",
    };
  }

  /**
   * Send a WhatsApp message.
   *
   * The WhatsApp Business number is the operator's own registered number.
   * Without it the provider has nowhere to send from, so it is an
   * configuration error rather than a message the customer will not get.
   */
  private async sendWhatsApp(
    request: NotificationRequest,
  ): Promise<NotificationSendResult> {
    if (!this.config.waNumber) {
      throw new NotificationProviderError(
        `This operator has no WhatsApp Business number configured. Set ${ENV_WA_NUMBER} before sending WhatsApp messages.`,
      );
    }

    const payload = {
      username: this.config.username,
      waNumber: this.config.waNumber,
      phoneNumber: toE164(request.recipient),
      body: { message: request.body },
    };

    const response = await this.transport({
      url: this.whatsappUrl,
      method: "POST",
      headers: {
        apiKey: this.config.apiKey,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      timeoutMs: this.config.timeoutMs,
    });

    const parsed = parseJson<WhatsAppResponse>(response.body);

    if (response.status < 200 || response.status >= 300) {
      throw new NotificationProviderError(
        `Africa's Talking rejected the WhatsApp message with HTTP ${response.status}: ${errorText(parsed, response.body)}`,
        { status: response.status },
      );
    }

    const status = parsed?.status ?? "";
    const messageId =
      parsed?.messageId ??
      (Array.isArray(parsed?.messages) ? parsed.messages[0]?.messageId : undefined);

    if (status && !/^success/i.test(status)) {
      throw new NotificationProviderError(
        `Africa's Talking refused the WhatsApp message: ${status}${
          parsed?.errorMessage ? ` (${parsed.errorMessage})` : ""
        }`,
        { status: response.status, code: status },
      );
    }

    if (!messageId) {
      throw new NotificationProviderError(
        `Africa's Talking accepted the WhatsApp message but returned no message id: ${truncate(response.body)}`,
        { status: response.status },
      );
    }

    return { providerRef: messageId, status: "sent" };
  }
}

/** Build a sender from the environment. */
export function createAfricasTalkingSender(options: {
  config?: AfricasTalkingConfig;
  transport?: HttpTransport;
  env?: NodeJS.ProcessEnv;
} = {}): AfricasTalkingSender {
  const config = options.config ?? configFromEnv(options.env ?? process.env);
  return new AfricasTalkingSender(config, options.transport);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Normalise a phone number to E.164.
 *
 * The platform stores whatever the customer gave, and that is often a local
 * Kenyan number. Africa's Talking wants the country code, so "0712345678",
 * "254712345678", "+254 712 345 678" and "712345678" all become
 * "+254712345678".
 *
 * A number that matches none of the known Kenyan shapes is passed through
 * rather than guessed at, so the provider's own error is what the operator
 * sees. Guessing would mean a message to the wrong person.
 */
export function toE164(phone: string, defaultCountryCode = "254"): string {
  const digits = phone.replace(/\D/g, "");

  if (digits.startsWith("00") && digits.length > 2) return `+${digits.slice(2)}`;
  if (digits.length === 10 && digits.startsWith("0")) {
    return `+${defaultCountryCode}${digits.slice(1)}`;
  }
  if (digits.length === 9) return `+${defaultCountryCode}${digits}`;
  if (digits.length === 12) return `+${digits}`;

  return `+${digits}`;
}

/** The error fields any provider response may carry. */
interface ProviderErrorBody {
  errorMessage?: string;
  error?: string;
  message?: string;
  description?: string;
  SMSMessageData?: { Message?: string };
}

/** The parts of an SMS response the platform reads. */
interface SmsResponse extends ProviderErrorBody {
  SMSMessageData?: {
    Message?: string;
    Recipients?: Array<{
      number?: string;
      statusCode?: number;
      status?: string;
      messageId?: string;
      cost?: string;
    }>;
  };
}

/** The parts of a WhatsApp response the platform reads. */
interface WhatsAppResponse extends ProviderErrorBody {
  status?: string;
  messageId?: string;
  phoneNumber?: string;
  messages?: Array<{ messageId?: string }>;
}

/** Parse a JSON body, or null when the provider did not send JSON. */
function parseJson<T>(body: string): T | null {
  try {
    const parsed: unknown = JSON.parse(body);
    return typeof parsed === "object" && parsed !== null ? (parsed as T) : null;
  } catch {
    return null;
  }
}

/** The provider's own error text, whichever field it used. */
function errorText(
  parsed: ProviderErrorBody | null,
  body: string,
): string {
  if (!parsed) return truncate(body);

  const text =
    parsed.errorMessage ??
    parsed.error ??
    parsed.message ??
    parsed.description ??
    parsed.SMSMessageData?.Message;

  return typeof text === "string" && text.length > 0 ? text : truncate(body);
}

/** Keep a provider body short enough to store in a log column. */
function truncate(body: string, max = 500): string {
  const clean = body.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 3)}...`;
}

