/**
 * The dispatch_notifications job handler.
 *
 * The handler is thin, so the test is thin too: it is registered where the
 * registry can find it, it sends the tenant's queued notifications, and it
 * says so when the provider is not configured.
 */

import { describe, it, expect, afterEach } from "vitest";
import { getJobHandler, listJobHandlers } from "@/lib/worker/registry";
import type { JobContext } from "@/lib/worker/types";
import {
  DISPATCH_NOTIFICATIONS_JOB,
  dispatchNotificationsJob,
} from "./notifications";
import type {
  NotificationRow,
  NotificationStore,
} from "@/lib/notifications/dispatcher";
import type {
  NotificationRequest,
  NotificationSendResult,
  NotificationSender,
} from "@/lib/notifications/types";

const TENANT = "11111111-1111-1111-1111-111111111111";

function row(overrides: Partial<NotificationRow> = {}): NotificationRow {
  return {
    id: "22222222-2222-2222-2222-222222222222",
    tenantId: TENANT,
    kind: "receipt",
    channel: "sms",
    recipient: "+254712345678",
    body: "Payment received.",
    status: "queued",
    providerRef: null,
    error: null,
    sentAt: null,
    createdAt: new Date("2026-03-12T08:00:00.000Z"),
    ...overrides,
  };
}

/** A store that hands back one row and remembers what was written. */
class OneRowStore implements NotificationStore {
  readonly sent: Array<{ id: string; providerRef: string }> = [];

  constructor(private readonly rows: NotificationRow[]) {}

  async ready({ tenantId }: { tenantId: string }): Promise<NotificationRow[]> {
    return this.rows.filter((r) => r.tenantId === tenantId).map((r) => ({ ...r }));
  }

  async claim(): Promise<boolean> {
    return true;
  }

  async noteAttempt(): Promise<void> {}

  async markSent({
    id,
    providerRef,
  }: {
    id: string;
    providerRef: string;
  }): Promise<void> {
    this.sent.push({ id, providerRef });
  }

  async markFailed(): Promise<void> {}
}

class RecordingSender implements NotificationSender {
  readonly requests: NotificationRequest[] = [];

  async send(request: NotificationRequest): Promise<NotificationSendResult> {
    this.requests.push(request);
    return { providerRef: "ATXid_1", status: "sent" };
  }
}

const ctx: JobContext = {
  jobId: "job-1",
  kind: DISPATCH_NOTIFICATIONS_JOB,
  tenantId: TENANT,
  payload: {},
  attempts: 1,
};

const savedEnv = { ...process.env };

afterEach(() => {
  process.env = { ...savedEnv };
});

describe("registration", () => {
  it("registers the handler where the queue can find it", () => {
    expect(getJobHandler(DISPATCH_NOTIFICATIONS_JOB)).toBe(
      dispatchNotificationsJob,
    );
    expect(listJobHandlers()).toContain(DISPATCH_NOTIFICATIONS_JOB);
  });
});

describe("the handler", () => {
  it("sends the tenant's queued notifications", async () => {
    const store = new OneRowStore([row()]);
    const sender = new RecordingSender();

    const result = await dispatchNotificationsJob(ctx, { store, sender });

    expect(result.ok).toBe(true);
    expect(sender.requests).toHaveLength(1);
    expect(store.sent).toEqual([
      { id: "22222222-2222-2222-2222-222222222222", providerRef: "ATXid_1" },
    ]);
    expect(result.detail).toContain("1 sent");
  });

  it("reports a failed notification instead of claiming success", async () => {
    const store = new OneRowStore([row()]);
    const sender: NotificationSender = {
      async send(): Promise<NotificationSendResult> {
        throw new Error("Gateway timeout");
      },
    };

    const result = await dispatchNotificationsJob(ctx, {
      store,
      sender,
      maxAttempts: 2,
    });

    expect(result.ok).toBe(false);
    expect(result.detail).toContain("1 failed");
  });

  it("fails loudly when the provider is not configured", async () => {
    delete process.env.AFRICASTALKING_API_KEY;
    delete process.env.AFRICASTALKING_USERNAME;

    // A missing credential is an error, not a silent no-op: a job that
    // quietly did nothing looks exactly like a job that had nothing to do.
    await expect(dispatchNotificationsJob(ctx)).rejects.toThrow(
      /AFRICASTALKING_API_KEY/,
    );
  });
});
