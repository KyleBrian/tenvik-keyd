import assert from "node:assert/strict";
import test from "node:test";
import {
  dispatchNotifications,
  type NotificationRow,
  type NotificationStore,
} from "./dispatcher";
import type { NotificationSender } from "./types";

const row: NotificationRow = {
  id: "notification-1",
  tenantId: "tenant-1",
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

test("provider configuration failure happens before a notification is claimed", async () => {
  let claimed = false;
  const store: NotificationStore = {
    async ready() { return [{ ...row }]; },
    async claim() { claimed = true; return true; },
    async noteAttempt() {},
    async markSent() {},
    async markFailed() {},
  };
  const sender: NotificationSender = {
    prepare() {
      throw new Error("Mobile Sasa is not configured");
    },
    async send() {
      throw new Error("send must not run when preparation fails");
    },
  };

  const summary = await dispatchNotifications({
    tenantId: row.tenantId,
    sender,
    store,
    retryDelayMs: 0,
  });

  assert.equal(claimed, false);
  assert.equal(row.status, "queued");
  assert.equal(summary.skipped, 1);
  assert.match(summary.configurationErrors[0] ?? "", /Mobile Sasa is not configured/);
});
