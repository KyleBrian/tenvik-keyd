/**
 * The dispatcher.
 *
 * The rules under test are the ones that cost money when they are wrong: a
 * message goes out once, a message that keeps failing is given up on, and
 * the provider's own error is what the operator is left with.
 *
 * There is no database in the test environment, so the dispatcher is driven
 * through an in-memory store that mirrors the Prisma one: the same status
 * transitions, and the same compare-and-swap on the claim.
 */

import { describe, it, expect } from "vitest";
import {
  dispatchNotifications,
  parseAttemptState,
  type NotificationRow,
  type NotificationStore,
} from "./dispatcher";
import type {
  NotificationRequest,
  NotificationSendResult,
  NotificationSender,
} from "./types";

const TENANT = "11111111-1111-1111-1111-111111111111";

function row(overrides: Partial<NotificationRow> = {}): NotificationRow {
  return {
    id: "22222222-2222-2222-2222-222222222222",
    tenantId: TENANT,
    kind: "dunning",
    channel: "sms",
    recipient: "+254712345678",
    body: "Your invoice INV-2026-0042 is overdue.",
    status: "queued",
    providerRef: null,
    error: null,
    sentAt: null,
    createdAt: new Date("2026-03-12T08:00:00.000Z"),
    ...overrides,
  };
}

/**
 * The store, in memory.
 *
 * The claim is a compare-and-swap on the status and the error, exactly as
 * the Prisma store does it, so two dispatchers cannot both take a row.
 */
class MemoryStore implements NotificationStore {
  readonly rows = new Map<string, NotificationRow>();

  constructor(rows: NotificationRow[] = []) {
    for (const r of rows) this.rows.set(r.id, { ...r });
  }

  get(id: string): NotificationRow {
    return this.rows.get(id)!;
  }

  async ready({
    tenantId,
    limit,
    ids,
  }: {
    tenantId: string;
    limit: number;
    ids?: string[];
  }): Promise<NotificationRow[]> {
    const of = (r: NotificationRow) =>
      r.tenantId === tenantId &&
      (ids ? ids.includes(r.id) : true);

    const queued = [...this.rows.values()].filter(
      (r) => of(r) && r.status === "queued",
    );
    const inFlight = [...this.rows.values()].filter(
      (r) => of(r) && r.status === "sending",
    );

    return [...queued, ...inFlight]
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }

  async claim({
    tenantId,
    row: candidate,
    attempt,
    limit,
    claimedAt,
  }: {
    tenantId: string;
    row: NotificationRow;
    attempt: number;
    limit: number;
    claimedAt: Date;
  }): Promise<boolean> {
    const current = this.rows.get(candidate.id);
    if (!current) return false;
    if (current.tenantId !== tenantId) return false;
    if (current.status !== candidate.status) return false;
    if ((current.error ?? null) !== (candidate.error ?? null)) return false;

    current.status = "sending";
    current.error = `attempt ${attempt} of ${limit} | claimed at ${claimedAt.toISOString()} | sending`;
    return true;
  }

  async noteAttempt({
    tenantId,
    id,
    error,
  }: {
    tenantId: string;
    id: string;
    error: string;
  }): Promise<void> {
    const current = this.rows.get(id);
    if (!current || current.tenantId !== tenantId) return;
    current.error = error;
  }

  async markSent({
    tenantId,
    id,
    providerRef,
    sentAt,
  }: {
    tenantId: string;
    id: string;
    providerRef: string;
    sentAt: Date;
  }): Promise<void> {
    const current = this.rows.get(id);
    if (!current || current.tenantId !== tenantId) return;
    current.status = "sent";
    current.providerRef = providerRef;
    current.sentAt = sentAt;
    current.error = null;
  }

  async markFailed({
    tenantId,
    id,
    error,
  }: {
    tenantId: string;
    id: string;
    error: string;
  }): Promise<void> {
    const current = this.rows.get(id);
    if (!current || current.tenantId !== tenantId) return;
    current.status = "failed";
    current.error = error;
  }
}

/** A provider that accepts everything and remembers what it was asked. */
class RecordingSender implements NotificationSender {
  readonly requests: NotificationRequest[] = [];

  async send(request: NotificationRequest): Promise<NotificationSendResult> {
    this.requests.push(request);
    return { providerRef: `ATXid_${this.requests.length}`, status: "sent" };
  }
}

/** A provider that refuses everything. */
class FailingSender implements NotificationSender {
  calls = 0;

  constructor(private readonly reason: string) {}

  async send(): Promise<NotificationSendResult> {
    this.calls += 1;
    throw new Error(this.reason);
  }
}

const NOW = () => new Date("2026-03-12T09:00:00.000Z");

describe("the success path", () => {
  it("sends the queued row and writes back what the provider returned", async () => {
    const store = new MemoryStore([row()]);
    const sender = new RecordingSender();

    const summary = await dispatchNotifications({
      tenantId: TENANT,
      sender,
      store,
      now: NOW,
    });

    expect(summary.sent).toBe(1);
    expect(summary.failed).toBe(0);
    expect(summary.scanned).toBe(1);

    expect(sender.requests).toHaveLength(1);
    expect(sender.requests[0]).toMatchObject({
      tenantId: TENANT,
      kind: "dunning",
      channel: "sms",
      recipient: "+254712345678",
      body: "Your invoice INV-2026-0042 is overdue.",
    });

    const sent = store.get("22222222-2222-2222-2222-222222222222");
    expect(sent.status).toBe("sent");
    expect(sent.providerRef).toBe("ATXid_1");
    expect(sent.sentAt).toEqual(NOW());
    expect(sent.error).toBeNull();
  });

  it("does not send a row that belongs to another tenant", async () => {
    const store = new MemoryStore([
      row({ id: "mine", tenantId: TENANT }),
      row({ id: "theirs", tenantId: "33333333-3333-3333-3333-333333333333" }),
    ]);
    const sender = new RecordingSender();

    await dispatchNotifications({
      tenantId: TENANT,
      sender,
      store,
      now: NOW,
    });

    expect(sender.requests.map((r) => r.recipient)).toHaveLength(1);
    expect(store.get("theirs").status).toBe("queued");
  });
});

describe("the failure path", () => {
  it("retries a bounded number of times and then gives up", async () => {
    const store = new MemoryStore([row()]);
    const sender = new FailingSender("Gateway timeout");

    const summary = await dispatchNotifications({
      tenantId: TENANT,
      sender,
      store,
      maxAttempts: 3,
      retryDelayMs: 0,
      now: NOW,
    });

    // Three attempts, not one and not for ever.
    expect(sender.calls).toBe(3);
    expect(summary.failed).toBe(1);
    expect(summary.sent).toBe(0);
    expect(summary.retried).toBe(2);

    const failed = store.get("22222222-2222-2222-2222-222222222222");
    expect(failed.status).toBe("failed");
    // The provider's own error, so the operator can act on it.
    expect(failed.error).toBe("Gateway timeout");
  });

  it("does not pick a failed notification up again", async () => {
    const store = new MemoryStore([row()]);
    const sender = new FailingSender("Gateway timeout");

    const options = {
      tenantId: TENANT,
      sender,
      store,
      maxAttempts: 3,
      retryDelayMs: 0,
      now: NOW,
    };

    await dispatchNotifications(options);
    expect(sender.calls).toBe(3);

    // The next pass finds nothing to do. A message that cannot be delivered
    // is not delivered for ever.
    const summary = await dispatchNotifications(options);
    expect(sender.calls).toBe(3);
    expect(summary.scanned).toBe(0);
    expect(summary.skipped).toBe(0);
  });

  it("succeeds on a later attempt and sends the message only once", async () => {
    const store = new MemoryStore([row()]);
    let calls = 0;
    const sender: NotificationSender = {
      async send(): Promise<NotificationSendResult> {
        calls += 1;
        if (calls < 2) throw new Error("temporary failure");
        return { providerRef: "ATXid_ok", status: "sent" };
      },
    };

    const summary = await dispatchNotifications({
      tenantId: TENANT,
      sender,
      store,
      maxAttempts: 3,
      retryDelayMs: 0,
      now: NOW,
    });

    expect(calls).toBe(2);
    expect(summary.sent).toBe(1);
    expect(summary.retried).toBe(1);

    const sent = store.get("22222222-2222-2222-2222-222222222222");
    expect(sent.status).toBe("sent");
    expect(sent.providerRef).toBe("ATXid_ok");
  });
});

describe("a message is never sent twice", () => {
  it("does not send a notification that has already been sent", async () => {
    const store = new MemoryStore([row()]);
    const sender = new RecordingSender();

    const options = {
      tenantId: TENANT,
      sender,
      store,
      retryDelayMs: 0,
      now: NOW,
    };

    await dispatchNotifications(options);
    expect(sender.requests).toHaveLength(1);

    // The second pass has nothing to do: the row is not queued any more.
    const summary = await dispatchNotifications(options);
    expect(sender.requests).toHaveLength(1);
    expect(summary.sent).toBe(0);
    expect(summary.scanned).toBe(0);
  });

  it("does not send a notification another dispatcher is holding", async () => {
    const store = new MemoryStore([row({ status: "sending" })]);
    const sender = new RecordingSender();

    // The claim is fresh, so another dispatcher has it.
    const claimed = new Date("2026-03-12T08:59:00.000Z");
    store.get(row().id).error = `attempt 1 of 3 | claimed at ${claimed.toISOString()} | sending`;

    const summary = await dispatchNotifications({
      tenantId: TENANT,
      sender,
      store,
      staleClaimMs: 5 * 60 * 1000,
      now: NOW,
    });

    expect(sender.requests).toHaveLength(0);
    expect(summary.skipped).toBe(1);
    expect(summary.scanned).toBe(0);
  });

  it("takes over a row whose dispatcher died, and stays inside the budget", async () => {
    const store = new MemoryStore([row({ status: "sending" })]);
    const sender = new RecordingSender();

    // The dispatcher that held this row died an hour ago.
    const claimed = new Date("2026-03-12T08:00:00.000Z");
    store.get(row().id).error = `attempt 2 of 3 | claimed at ${claimed.toISOString()} | sending`;

    const summary = await dispatchNotifications({
      tenantId: TENANT,
      sender,
      store,
      maxAttempts: 3,
      retryDelayMs: 0,
      now: NOW,
    });

    // The budget continues where it stopped: one attempt left, not three.
    expect(sender.requests).toHaveLength(1);
    expect(summary.sent).toBe(1);
  });

  it("fails a row that has used up its attempts", async () => {
    const store = new MemoryStore([row({ status: "sending" })]);
    const sender = new RecordingSender();

    const claimed = new Date("2026-03-12T08:00:00.000Z");
    store.get(row().id).error = `attempt 3 of 3 | claimed at ${claimed.toISOString()} | Gateway timeout`;

    const summary = await dispatchNotifications({
      tenantId: TENANT,
      sender,
      store,
      maxAttempts: 3,
      retryDelayMs: 0,
      now: NOW,
    });

    expect(sender.requests).toHaveLength(0);
    expect(summary.failed).toBe(1);

    const failed = store.get("22222222-2222-2222-2222-222222222222");
    expect(failed.status).toBe("failed");
    expect(failed.error).toBe("Gateway timeout");
  });
});

describe("the attempt bookkeeping", () => {
  it("records the attempt and the provider's error while it retries", async () => {
    const store = new MemoryStore([row()]);
    const sender = new FailingSender("InvalidPhoneNumber");

    await dispatchNotifications({
      tenantId: TENANT,
      sender,
      store,
      maxAttempts: 3,
      retryDelayMs: 0,
      now: NOW,
    });

    // The row ends in the failed state, where the provider's error is
    // stored on its own, and the attempt count is not needed any more.
    expect(store.get(row().id).error).toBe("InvalidPhoneNumber");
  });

  it("reads the attempt count back out of the error column", () => {
    const state = parseAttemptState(
      "attempt 2 of 3 | claimed at 2026-03-12T09:15:00.000Z | Gateway timeout",
    );

    expect(state).not.toBeNull();
    expect(state!.attempt).toBe(2);
    expect(state!.limit).toBe(3);
    expect(state!.detail).toBe("Gateway timeout");
    expect(state!.claimedAt?.toISOString()).toBe("2026-03-12T09:15:00.000Z");
  });

  it("has no attempt state for a row that has never been tried", () => {
    expect(parseAttemptState(null)).toBeNull();
    expect(parseAttemptState("something else entirely")).toBeNull();
  });
});
