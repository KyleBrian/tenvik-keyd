/**
 * Template output.
 *
 * The copy is a product decision, so it is worth a test that says what the
 * customer is told: the facts are in the message, the consequence is in the
 * message, and the next step is in the message. A template that quietly
 * loses the invoice number is a support call.
 */

import { describe, it, expect } from "vitest";
import {
  NOTIFICATION_KINDS,
  formatDate,
  isNotificationKind,
  renderDunning,
  renderExpiryWarning,
  renderReceipt,
  renderReactivation,
  renderSuspension,
  renderTemplate,
  type ExpiryWarningContext,
  type ReceiptContext,
  type SuspensionContext,
  type TemplateContext,
} from "./templates";

const NAME = "Amina Wanjiru";
const ACCESS = "ACC0001";
const INVOICE = "INV-2026-0042";
/** KES 1,200.50 — a value with cents, so a float would show up as a mistake. */
const AMOUNT = 120050n;

const receipt: ReceiptContext = {
  kind: "receipt",
  customerName: NAME,
  accessNumber: ACCESS,
  amountMinor: AMOUNT,
  invoiceNumber: INVOICE,
  paidOn: new Date("2026-03-12T09:15:00.000Z"),
};

const expiry: ExpiryWarningContext = {
  kind: "expiry_warning",
  customerName: NAME,
  accessNumber: ACCESS,
  expiresOn: new Date("2026-03-28T00:00:00.000Z"),
  daysRemaining: 5,
  invoiceNumber: INVOICE,
  amountMinor: AMOUNT,
  dueOn: new Date("2026-03-21T00:00:00.000Z"),
};

const dunning = {
  kind: "dunning" as const,
  customerName: NAME,
  accessNumber: ACCESS,
  amountMinor: AMOUNT,
  invoiceNumber: INVOICE,
  dueOn: new Date("2026-03-05T00:00:00.000Z"),
  daysOverdue: 7,
  suspendOn: new Date("2026-03-25T00:00:00.000Z"),
};

const suspension: SuspensionContext = {
  kind: "suspension",
  customerName: NAME,
  accessNumber: ACCESS,
  amountMinor: AMOUNT,
  invoiceNumber: INVOICE,
  dueOn: new Date("2026-03-05T00:00:00.000Z"),
  daysOverdue: 7,
  suspendedOn: new Date("2026-03-12T00:00:00.000Z"),
};

const reactivation = {
  kind: "reactivation" as const,
  customerName: NAME,
  accessNumber: ACCESS,
  amountMinor: AMOUNT,
  invoiceNumber: INVOICE,
  paidOn: new Date("2026-03-12T09:15:00.000Z"),
};

describe("every kind renders", () => {
  const cases: Array<{ kind: string; context: TemplateContext }> = [
    { kind: "receipt", context: receipt },
    { kind: "expiry_warning", context: expiry },
    { kind: "dunning", context: dunning },
    { kind: "suspension", context: suspension },
    { kind: "reactivation", context: reactivation },
  ];

  it("covers every kind the platform knows about", () => {
    expect(cases.map((c) => c.kind).sort()).toEqual([...NOTIFICATION_KINDS].sort());
  });

  for (const { kind, context } of cases) {
    it(`renders ${kind} with the customer's facts in it`, () => {
      const body = renderTemplate(context);

      expect(body.length).toBeGreaterThan(0);
      expect(body).toContain(NAME);
      expect(body).toContain(ACCESS);
      // The money is formatted, not dumped as a number of minor units.
      expect(body).toContain("KES 1,200.50");
      expect(body).not.toContain("120050");
      // Nothing unrendered leaks into a message the customer reads.
      expect(body).not.toContain("undefined");
      expect(body).not.toContain("NaN");
      expect(body).not.toContain("[object Object]");
    });
  }
});

describe("receipt", () => {
  const body = renderReceipt(receipt);

  it("confirms the payment and the invoice it settles", () => {
    expect(body).toContain("payment of KES 1,200.50");
    expect(body).toContain(INVOICE);
  });

  it("names the access number and the date it was paid", () => {
    expect(body).toContain("ACC0001");
    expect(body).toContain("12 March 2026");
  });

  it("does not promise anything about the service", () => {
    expect(body).not.toMatch(/guarantee|within \d+ (minute|hour)/i);
  });
});

describe("expiry warning", () => {
  const body = renderExpiryWarning(expiry);

  it("says when the service ends and how long that is", () => {
    expect(body).toContain("28 March 2026");
    expect(body).toContain("5 days");
  });

  it("says what to do about it", () => {
    expect(body).toContain(INVOICE);
    expect(body).toContain("M-Pesa");
    expect(body).toContain(ACCESS);
  });

  it("says what happens if the customer does nothing", () => {
    expect(body).toContain("your access is withdrawn");
  });

  it("works without an invoice being raised yet", () => {
    const withoutInvoice = renderExpiryWarning({
      kind: "expiry_warning",
      customerName: NAME,
      accessNumber: ACCESS,
      expiresOn: new Date("2026-03-28T00:00:00.000Z"),
      daysRemaining: 1,
    });

    expect(withoutInvoice).toContain("1 day");
    expect(withoutInvoice).toContain("renew");
    expect(withoutInvoice).toContain("your access is withdrawn");
  });
});

describe("dunning", () => {
  const body = renderDunning(dunning);

  it("states the actual consequence", () => {
    // The customer has to be able to read off what happens next, and when.
    expect(body).toContain("will be suspended on 25 March 2026");
  });

  it("states the actual next step", () => {
    expect(body).toContain("pay KES 1,200.50 with M-Pesa");
    expect(body).toContain(`account number ${ACCESS} as the account reference`);
  });

  it("says what is unpaid and how late it is", () => {
    expect(body).toContain(INVOICE);
    expect(body).toContain("7 days overdue");
    expect(body).toContain("5 March 2026");
  });

  it("does not name a suspension day the platform has not fixed", () => {
    const noFixedDay = renderDunning({
      ...dunning,
      suspendOn: undefined,
    });

    expect(noFixedDay).toContain("will be suspended if");
    expect(noFixedDay).not.toContain("25 March 2026");
  });

  it("agrees in number with the days overdue", () => {
    expect(renderDunning({ ...dunning, daysOverdue: 1 })).toContain("1 day overdue");
  });
});

describe("suspension", () => {
  const body = renderSuspension(suspension);

  it("states the actual consequence", () => {
    expect(body).toContain("was suspended on 12 March 2026");
    expect(body).toContain(INVOICE);
    expect(body).toContain("7 days");
  });

  it("states the actual next step", () => {
    expect(body).toContain("pay KES 1,200.50 with M-Pesa");
    expect(body).toContain(`account number ${ACCESS} as the account reference`);
  });

  it("does not promise a reconnection time", () => {
    expect(body).not.toMatch(/within \d+ (minute|hour|day)/i);
    expect(body).toContain("restored when the payment is received");
  });
});

describe("reactivation", () => {
  const body = renderReactivation(reactivation);

  it("confirms the payment and that access is back", () => {
    expect(body).toContain("payment of KES 1,200.50");
    expect(body).toContain(INVOICE);
    expect(body).toContain("has been restored");
    expect(body).toContain("12 March 2026");
  });
});

describe("helpers", () => {
  it("formats a date in UTC, the way the platform stores it", () => {
    // 23:30 UTC is already the next day in Kenya. The invoice says 23:30,
    // so the message must say 23:30 too.
    expect(formatDate(new Date("2026-03-12T23:30:00.000Z"))).toBe(
      "12 March 2026",
    );
  });

  it("narrows a kind from an untrusted string", () => {
    expect(isNotificationKind("dunning")).toBe(true);
    expect(isNotificationKind("promotion")).toBe(false);
  });
});
