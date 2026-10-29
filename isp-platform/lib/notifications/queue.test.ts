/**
 * Queueing a customer notification.
 *
 * The point of the queue helper is that the body of a message is never
 * written at the call site: it comes out of the template, so the wording a
 * customer reads is the wording that was reviewed.
 */

import { describe, it, expect } from "vitest";
import { queueNotification, type NotificationWriter } from "./queue";

const TENANT = "11111111-1111-1111-1111-111111111111";

function recordingWriter(): { writer: NotificationWriter; rows: Array<Record<string, string>> } {
  const rows: Array<Record<string, string>> = [];
  return {
    rows,
    writer: {
      async insert(params) {
        rows.push({ ...params });
        return { id: "row-1" };
      },
    },
  };
}

describe("queueNotification", () => {
  it("renders the body from the template and queues the row", async () => {
    const { writer, rows } = recordingWriter();

    const result = await queueNotification(
      {
        tenantId: TENANT,
        kind: "dunning",
        channel: "sms",
        recipient: "+254712345678",
        context: {
          kind: "dunning",
          customerName: "Amina Wanjiru",
          accessNumber: "ACC0001",
          amountMinor: 120050n,
          invoiceNumber: "INV-2026-0042",
          dueOn: new Date("2026-03-05T00:00:00.000Z"),
          daysOverdue: 7,
          suspendOn: new Date("2026-03-25T00:00:00.000Z"),
        },
      },
      writer,
    );

    expect(result.id).toBe("row-1");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tenantId).toBe(TENANT);
    expect(rows[0]!.kind).toBe("dunning");
    expect(rows[0]!.channel).toBe("sms");
    expect(rows[0]!.recipient).toBe("+254712345678");
    expect(rows[0]!.status).toBe("queued");
    expect(rows[0]!.body).toContain("Amina Wanjiru");
    expect(rows[0]!.body).toContain("will be suspended on 25 March 2026");
  });
});
