/**
 * Tests for the console's insight layer.
 *
 * The counting happens in SQL and is exercised against a real database by
 * the deployment gate. What is tested here is the part that decides what an
 * operator sees first, because that ordering is a judgement, and a judgement
 * that nobody checks is a judgement that drifts.
 */
import { describe, it, expect } from "vitest";
import {
  prioritise,
  attentionCount,
  AGEING_ORDER,
  AGEING_LABELS,
  ATTENTION_LINKS,
  RECONCILE_LABELS,
  PROVISION_LABELS,
  VOUCHER_LABELS,
  type AttentionItem,
} from "./insights";

function item(
  kind: string,
  itemCount: number,
  severity: AttentionItem["severity"],
  amountMinor = 0n,
): AttentionItem {
  return {
    kind,
    label: kind,
    severity,
    itemCount,
    amountMinor,
  };
}

describe("what needs attention first", () => {
  it("puts the serious thing above the warning", () => {
    const sorted = prioritise([
      item("trials_ending", 1, "warn"),
      item("provisioning_failed", 1, "bad"),
    ]);
    expect(sorted[0]!.kind).toBe("provisioning_failed");
  });

  it("puts the bigger amount first within the same severity", () => {
    const sorted = prioritise([
      item("unpaid_overdue", 2, "warn", 900n),
      item("payment_failed", 1, "warn", 400_000n),
    ]);
    expect(sorted[0]!.kind).toBe("payment_failed");
  });

  it("leaves out anything with nothing wrong with it", () => {
    const sorted = prioritise([
      item("provisioning_failed", 0, "bad"),
      item("trials_ending", 3, "warn"),
    ]);
    expect(sorted.map((entry) => entry.kind)).toEqual(["trials_ending"]);
  });

  it("does not change the list it was given", () => {
    const original = [item("a", 1, "warn"), item("b", 1, "bad")];
    const copy = [...original];
    prioritise(original);
    expect(original).toEqual(copy);
  });

  it("counts the items, not the kinds", () => {
    expect(
      attentionCount([
        item("a", 3, "warn"),
        item("b", 4, "bad"),
        item("c", 0, "info"),
      ]),
    ).toBe(7);
  });
});

describe("the labels", () => {
  it("names every ageing bucket an operator will see", () => {
    for (const bucket of AGEING_ORDER) {
      expect(AGEING_LABELS[bucket]).toBeTruthy();
    }
  });

  it("orders the ageing buckets oldest last, not alphabetically", () => {
    // "d1_30" sorts before "d31_60" as a string, which would put the
    // newest money first. The order is stated, not derived.
    expect(AGEING_ORDER).toEqual([
      "not_due",
      "d1_30",
      "d31_60",
      "d61_90",
      "d90_plus",
    ]);
    const sorted = [...AGEING_ORDER].sort();
    expect(AGEING_ORDER).not.toEqual(sorted);
  });

  it("gives every reconciliation bucket a name", () => {
    for (const bucket of [
      "settled",
      "pending",
      "failed",
      "event_without_intent",
      "intent_without_event",
    ]) {
      expect(RECONCILE_LABELS[bucket]).toBeTruthy();
    }
  });

  it("gives every provisioning state a name", () => {
    for (const state of ["pending", "applied", "failed", "drifted"]) {
      expect(PROVISION_LABELS[state]).toBeTruthy();
    }
  });

  it("gives every voucher status a name", () => {
    for (const status of ["unused", "active", "expired", "disabled"]) {
      expect(VOUCHER_LABELS[status]).toBeTruthy();
    }
  });
});

describe("every alert has a next step", () => {
  it("links each kind of trouble to the screen that fixes it", () => {
    for (const kind of [
      "unpaid_overdue",
      "payment_failed",
      "provisioning_failed",
      "provisioning_pending",
      "trials_ending",
      "unmatched_callbacks",
      "vouchers_expiring",
    ]) {
      const link = ATTENTION_LINKS[kind];
      expect(link, `no link for ${kind}`).toBeTruthy();
      expect(link!.href.startsWith("/dashboard/")).toBe(true);
      expect(link!.label.length).toBeGreaterThan(0);
    }
  });
});
