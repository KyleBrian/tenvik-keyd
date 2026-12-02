/**
 * Primary notification routing.
 *
 * Mobile Sasa is the primary SMS provider. Africa's Talking is retained only
 * for the existing WhatsApp path until that channel is migrated separately.
 */

import { createAfricasTalkingSender } from "./africas-talking";
import { createMobileSasaSender } from "./mobile-sasa";
import type { NotificationRequest, NotificationSender } from "../types";

export function createPrimaryNotificationSender(options: {
  env?: NodeJS.ProcessEnv;
} = {}): NotificationSender {
  let smsSender: ReturnType<typeof createMobileSasaSender> | undefined;
  let whatsappSender: ReturnType<typeof createAfricasTalkingSender> | undefined;

  const getSmsSender = () => {
    smsSender ??= createMobileSasaSender({ env: options.env });
    return smsSender;
  };
  const getWhatsAppSender = () => {
    whatsappSender ??= createAfricasTalkingSender({ env: options.env });
    return whatsappSender;
  };

  return {
    prepare(request: NotificationRequest) {
      if (request.channel === "sms") getSmsSender().prepare(request);
      else if (request.channel === "whatsapp") getWhatsAppSender();
    },
    send(request: NotificationRequest) {
      if (request.channel === "sms") return getSmsSender().send(request);
      return getWhatsAppSender().send(request);
    },
  };
}
