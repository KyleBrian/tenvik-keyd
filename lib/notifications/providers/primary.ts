/**
 * Primary notification routing.
 *
 * Mobile Sasa is the primary SMS provider. Africa's Talking is retained only
 * for the existing WhatsApp path until that channel is migrated separately.
 */

import { createAfricasTalkingSender } from "./africas-talking";
import { createMobileSasaSender } from "./mobile-sasa";
import type { NotificationRequest, NotificationSender } from "../types";

export function createPrimaryNotificationSender(): NotificationSender {
  let smsSender: ReturnType<typeof createMobileSasaSender> | undefined;
  let whatsappSender: ReturnType<typeof createAfricasTalkingSender> | undefined;

  return {
    send(request: NotificationRequest) {
      if (request.channel === "sms") {
        smsSender ??= createMobileSasaSender();
        return smsSender.send(request);
      }

      whatsappSender ??= createAfricasTalkingSender();
      return whatsappSender.send(request);
    },
  };
}
