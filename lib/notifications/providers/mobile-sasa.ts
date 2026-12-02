/**
 * Mobile Sasa SMS provider.
 *
 * SMS only. WhatsApp remains on its existing provider until a separate
 * migration is approved. The v2 endpoint gives each notification a stable
 * tracking ID, which is the notification row ID supplied by the dispatcher.
 */

import { randomUUID } from "node:crypto";
import type {
  NotificationRequest,
  NotificationSendResult,
  NotificationSender,
} from "../types";

const API_URL = "https://api.mobilesasa.com/v2/send/message";
const DEFAULT_TIMEOUT_MS = 15_000;

export interface MobileSasaConfig {
  token: string;
  senderId: string;
  otpSenderId?: string;
  timeoutMs: number;
  callbackUrl?: string;
  requireDlr?: boolean;
}

export interface MobileSasaTransportRequest {
  url: string;
  method: "POST";
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
}

export interface MobileSasaTransportResponse {
  status: number;
  body: string;
}

export type MobileSasaTransport = (
  request: MobileSasaTransportRequest,
) => Promise<MobileSasaTransportResponse>;

interface MobileSasaResponse {
  status?: boolean;
  responseCode?: string;
  message?: string;
  messageId?: string;
  cost?: number;
}

export class MobileSasaError extends Error {
  readonly provider = "mobile-sasa";
  readonly status?: number;
  readonly code?: string;
  readonly deliveryOutcomeUnknown: boolean;

  constructor(
    message: string,
    options: {
      status?: number;
      code?: string;
      cause?: unknown;
      deliveryOutcomeUnknown?: boolean;
    } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "MobileSasaError";
    this.status = options.status;
    this.code = options.code;
    this.deliveryOutcomeUnknown = options.deliveryOutcomeUnknown ?? false;
  }
}

export function mobileSasaConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): MobileSasaConfig {
  const token = env.MOBILESASA_API_TOKEN?.trim();
  const senderId = env.MOBILESASA_SENDER_ID?.trim();

  if (!token) {
    throw new MobileSasaError(
      "Mobile Sasa is not configured. Set MOBILESASA_API_TOKEN.",
    );
  }
  if (!senderId) {
    throw new MobileSasaError(
      "Mobile Sasa is not configured. Set MOBILESASA_SENDER_ID to an approved sender ID.",
    );
  }

  const timeout = Number.parseInt(env.MOBILESASA_TIMEOUT_MS ?? "", 10);
  const appUrl = env.APP_URL?.trim() || env.APP_BASE_URL?.trim();

  return {
    token,
    senderId,
    otpSenderId: env.MOBILESASA_OTP_SENDER_ID?.trim() || undefined,
    timeoutMs:
      Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_TIMEOUT_MS,
    callbackUrl:
      env.MOBILESASA_DLR_CALLBACK_URL?.trim() ||
      (appUrl
        ? `${appUrl.replace(/\\/$/, "")}/api/webhooks/mobilesasa/dlr`
        : undefined),
    requireDlr: env.NODE_ENV === "production",
  };
}

export function createMobileSasaTransport(): MobileSasaTransport {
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

export class MobileSasaSender implements NotificationSender {
  private readonly config: MobileSasaConfig;
  private readonly transport: MobileSasaTransport;

  constructor(config: MobileSasaConfig, transport?: MobileSasaTransport) {
    this.config = config;
    this.transport = transport ?? createMobileSasaTransport();
  }

  prepare(request: NotificationRequest): void {
    if (request.channel !== "sms") {
      throw new MobileSasaError(
        `Mobile Sasa SMS provider cannot prepare channel "${String(request.channel)}".`,
      );
    }

    if (request.kind === "portal_otp" && !this.config.otpSenderId) {
      throw new MobileSasaError(
        "Portal OTP delivery requires MOBILESASA_OTP_SENDER_ID: configure a dedicated transactional sender with duplicate sends enabled.",
      );
    }

    if (
      this.config.requireDlr &&
      (!this.config.callbackUrl || !this.config.callbackUrl.startsWith("https://"))
    ) {
      throw new MobileSasaError(
        "Production SMS requires a public HTTPS MOBILESASA_DLR_CALLBACK_URL or HTTPS APP_URL/APP_BASE_URL so delivery reports can be correlated.",
      );
    }
  }

  async send(request: NotificationRequest): Promise<NotificationSendResult> {
    if (request.channel !== "sms") {
      throw new MobileSasaError(
        `Mobile Sasa SMS provider cannot send channel "${String(request.channel)}".`,
      );
    }

    const senderId =
      request.kind === "portal_otp" ? this.config.otpSenderId : this.config.senderId;
    if (!senderId) {
      throw new MobileSasaError(
        "Portal OTP delivery requires MOBILESASA_OTP_SENDER_ID: configure a dedicated transactional sender with duplicate sends enabled.",
      );
    }

    const trackingId = request.trackingId?.trim() || randomUUID();
    const payload = {
      senderID: senderId,
      phone: normalizeKenyanPhone(request.recipient),
      message: request.body,
      // Prefix the tenant ID so the public DLR endpoint can restore the
      // tenant RLS context without a cross-tenant lookup.
      trackingId: `${request.tenantId}:${trackingId}`,
      ...(this.config.callbackUrl ? { callbackUrl: this.config.callbackUrl } : {}),
    };

    let response: MobileSasaTransportResponse;
    try {
      response = await this.transport({
        url: API_URL,
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.config.token}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        timeoutMs: this.config.timeoutMs,
      });
    } catch (error) {
      // A timeout/connection loss can happen after Mobile Sasa accepted the
      // message. Retrying blindly could send the same customer SMS twice.
      throw new MobileSasaError("Mobile Sasa request outcome is unknown; reconcile by tracking ID before retrying.", {
        cause: error,
        deliveryOutcomeUnknown: true,
      });
    }

    const parsed = parseResponse(response.body);

    if (response.status < 200 || response.status >= 300) {
      throw new MobileSasaError(
        `Mobile Sasa rejected the SMS with HTTP ${response.status}: ${safeMessage(parsed, response.body)}`,
        {
          status: response.status,
          code: parsed?.responseCode,
          deliveryOutcomeUnknown: response.status >= 500 || parsed?.responseCode === "0409",
        },
      );
    }

    if (parsed?.status !== true || parsed.responseCode !== "0200") {
      throw new MobileSasaError(
        `Mobile Sasa did not accept the SMS: ${safeMessage(parsed, response.body)}`,
        {
          status: response.status,
          code: parsed?.responseCode,
          deliveryOutcomeUnknown: parsed?.responseCode === "0409",
        },
      );
    }

    if (!parsed.messageId) {
      throw new MobileSasaError(
        "Mobile Sasa accepted the request but returned no message ID.",
        {
          status: response.status,
          code: parsed.responseCode,
          deliveryOutcomeUnknown: true,
        },
      );
    }

    // 0200 means accepted by the provider, not delivered to the handset.
    return { providerRef: parsed.messageId, status: "queued" };
  }
}

export function createMobileSasaSender(options: {
  config?: MobileSasaConfig;
  transport?: MobileSasaTransport;
  env?: NodeJS.ProcessEnv;
} = {}): MobileSasaSender {
  const config = options.config ?? mobileSasaConfigFromEnv(options.env ?? process.env);
  return new MobileSasaSender(config, options.transport);
}

function normalizeKenyanPhone(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, "");

  if (digits.startsWith("00") && digits.length > 2) return `+${digits.slice(2)}`;
  if (digits.length === 10 && digits.startsWith("0")) return `254${digits.slice(1)}`;
  if (digits.length === 9) return `254${digits}`;
  if (digits.length === 12 && digits.startsWith("254")) return digits;
  if (digits.length === 12) return digits;

  throw new MobileSasaError("Recipient phone number is not a supported Kenyan number.");
}

function parseResponse(body: string): MobileSasaResponse | null {
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === "object" && value !== null
      ? (value as MobileSasaResponse)
      : null;
  } catch {
    return null;
  }
}

function safeMessage(
  parsed: MobileSasaResponse | null,
  body: string,
): string {
  const message = parsed?.message?.trim();
  if (message) return message.slice(0, 300);
  return body.replace(/[ ]+/g, " ").trim().slice(0, 300) || "unknown provider error";
}
