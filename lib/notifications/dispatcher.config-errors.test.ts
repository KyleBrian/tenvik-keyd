import assert from "node:assert/strict";
import test from "node:test";
import {
  dispatchNotifications,
  type NotificationRow,
  type NotificationStore,
} from "./dispatcher";
import type { NotificationSender } from "./types";

const makeRow = (id: string, kind: string): NotificationRow => ({
  id,
  tenantId: "tenant-1",
  kind,
  channel: "sms",
  recipient: "0712345678",
  body: "Test message",
  status: "queued",
  providerRef: null,
  error: null,
  sentAt: null,
  createdAt: new Date("2026-12-01T10:00:00.000Z"),
});

test("an OTP configuration error does not block unrelated notifications", async () => {
  const otp = makeRow("otp-1", "portal_otp");
  const invoice = makeRow("invoice-1", "invoice_notice");
  const rows = [otp, invoice];
  const sent: string[] = [];
  const store: NotificationStore = {
    async ready() { return rows; },
    async claim({ row }) {
      row.status = "sending";
      return true;
    },
    async noteAttempt() {},
    async markSent({ id, providerRef, sentAt }) {
      const row = rows.find((item) => item.id === id)!;
      row.status = "sent";
      row.providerRef = providerRef;
      row.sentAt = sentAt;
    },
    async markFailed({ id }) {
      rows.find((item) => item.id === id)!.status = "failed";
    },
  };
  const sender: NotificationSender = {
    prepare(request) {
      if (request.kind === "portal_otp") {
        throw new Error("MOBILESASA_OTP_SENDER_ID is missing");
      }
    },
    async send(request) {
      sent.push(request.kind);
      return { providerRef: "provider-message-1", status: "queued" };
    },
  };

  const summary = await dispatchNotifications({
    tenantId: "tenant-1",
    sender,
    store,
    retryDelayMs: 0,
  });

  assert.deepEqual(sent, ["invoice_notice"]);
  assert.equal(otp.status, "queued");
  assert.equal(invoice.status, "sent");
  assert.equal(summary.sent, 1);
  assert.equal(summary.skipped, 1);
  assert.match(summary.configurationErrors[0] ?? "", /MOBILESASA_OTP_SENDER_ID/);
});
