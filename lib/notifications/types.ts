/**
 * Notification contract.
 *
 * One interface, several providers (SMS, WhatsApp). The dispatcher decides
 * what to send and when; the provider decides how it reaches the handset.
 * That split is what makes the dispatcher testable without a network.
 */

export type NotificationChannel = "sms" | "whatsapp";

export interface NotificationRequest {
  tenantId: string;
  /** receipt | expiry_warning | dunning | suspension | reactivation */
  kind: string;
  channel: NotificationChannel;
  recipient: string;
  body: string;
  /** Stable platform row ID, used to correlate provider responses and delivery reports. */
  trackingId?: string;
}

export interface NotificationSendResult {
  /** The provider's own message id, stored so a receipt can be matched. */
  providerRef: string;
  status: "sent" | "queued";
}

export interface NotificationSender {
  /** Validate/load channel configuration before a notification row is claimed. */
  prepare?(request: NotificationRequest): Promise<void> | void;
  send(request: NotificationRequest): Promise<NotificationSendResult>;
}
