import assert from "node:assert/strict";
import test from "node:test";
import {
  dispatchNotifications,
  type NotificationRow,
  type NotificationStore,
} from "./dispatcher";
import type { NotificationSender } from "./types";

test("an ambiguous provider outcome is quarantined instead of retried", async () => {
  const row: NotificationRow = {
    id: "22222222-2222-4222-8222-222222222222",
    tenantId: "11111111-1111-4111-8111-111111111111",
    kind: "invoice_notice",
    channel: "sms",
    recipient: "0712345678",
    body: "Your invoice is ready",
    status: "queued",
    providerRef: null,
    error: null,
    sentAt: null,
    createdAt: new Date("2026-12-01T10:00:00.000Z"),
  };
  let sendCalls = 0;
  let unknownError = "";
  const store: NotificationStore = {
    async ready() { return [{ ...row }]; },
    async claim() { return true; },
    async noteAttempt() {},
    async markSent() {},
    async markFailed() {},
    async markUnknown({ error }) { unknownError = error; },
  };
  const sender: NotificationSender = {
    async send() {
      sendCalls++;
      const error = new Error("Mobile Sasa request outcome is unknown") as Error & {
        deliveryOutcomeUnknown: boolean;
      };
      error.deliveryOutcomeUnknown = true;
      throw error;
    },
  };

  const summary = await dispatchNotifications({
    tenantId: row.tenantId,
    sender,
    store,
    retryDelayMs: 0,
  });

  assert.equal(sendCalls, 1);
  assert.match(unknownError, /outcome is unknown/);
  assert.equal(summary.uncertain, 1);
  assert.equal(summary.retried, 0);
  assert.equal(summary.failed, 0);
});
