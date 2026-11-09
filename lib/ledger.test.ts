/**
 * The journal on the home page.
 *
 * The journal is the signature of the site: the thing Tenvik can put on
 * its homepage that no other ISP platform can. So it is checked the way the
 * product is checked — by proving the arithmetic rather than by looking at
 * it.
 *
 * The important test is the second one. The console screenshot further
 * down the same page reads "17 active subscribers", "MRR KES 34K" and
 * "ARPU KES 2,000.00". The journal has to be the same operator's month, or
 * the page is showing two different businesses.
 */
import { describe, it, expect } from "vitest";
import { POSTINGS, totals, amount, ARPU, SUBSCRIBERS } from "@/components/ledger";

describe("the journal", () => {
  it("balances", () => {
    expect(totals.debits).toBe(totals.credits);
    expect(totals.debits - totals.credits).toBe(0);
  });

  it("is the demo operator's month, and ties to the console screenshot", () => {
    // KES 34,000.00 of subscription revenue, over 17 subscribers.
    expect(totals.revenue).toBe(3_400_000);
    expect(amount(totals.revenue)).toBe("34,000.00");

    // The screenshot's ARPU. If the journal and the dashboard ever stop
    // agreeing, this is where it shows.
    expect(totals.revenue / SUBSCRIBERS).toBe(200_000);
    expect(amount(totals.revenue / SUBSCRIBERS)).toBe("2,000.00");
    expect(ARPU).toBe(200_000);
  });

  it("bills the same three ways the demo database collects", () => {
    // Three M-Pesa float deposits, one cash sale, one invoice still owed.
    const byAccount = (name: string) =>
      POSTINGS.filter((posting) => posting.debit === name).reduce(
        (sum, posting) => sum + posting.amount,
        0,
      );
    expect(byAccount("M-Pesa Float")).toBe(1_000_000 + 1_200_000 + 900_000);
    expect(byAccount("Cash on Hand")).toBe(150_000);

    // The M-Pesa money, the cash and the invoice still owed add up to the
    // whole month. If they stop doing that, the journal has stopped being
    // a month.
    const collected = POSTINGS.filter((p) => !p.outstanding).reduce(
      (sum, p) => sum + p.amount,
      0,
    );
    const owing = POSTINGS.filter((p) => p.outstanding).reduce(
      (sum, p) => sum + p.amount,
      0,
    );
    expect(collected + owing).toBe(totals.revenue);
  });

  it("marks exactly one line as money that has not arrived", () => {
    // Copper is the attention colour, and it is used for one line: the
    // invoice still out with a customer. More than one and the colour
    // stops meaning anything.
    expect(POSTINGS.filter((posting) => posting.outstanding)).toHaveLength(1);
  });

  it("carries no posting with a zero or negative amount", () => {
    for (const posting of POSTINGS) {
      expect(posting.amount).toBeGreaterThan(0);
    }
  });

  it("gives every posting a reference and two accounts", () => {
    for (const posting of POSTINGS) {
      expect(posting.ref).toMatch(/^[A-Z]{2,3}-\d{4}$/);
      expect(posting.debit).not.toBe("");
      expect(posting.credit).not.toBe("");
    }
  });
});
