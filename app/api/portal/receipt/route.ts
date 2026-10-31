/**
 * The invoice receipt.
 *
 * WHY A SUBSCRIBER WANTS THIS
 *
 * It is the most requested thing in every ISP portal, and it is small.
 *
 * A subscriber who has paid wants something to keep. Not a PDF of a
 * dashboard screenshot — a receipt: what was billed, what was paid, when,
 * and by which reference.
 *
 * WHY IT IS AN HTML DOCUMENT AND NOT A PDF LIBRARY
 *
 * Three reasons, and the first is the important one.
 *
 * The first: a PDF library is a native dependency, and this platform's
 * operators have to be able to read the source of the thing that handles
 * their money. A native PDF renderer brings a font subsetter, a text
 * shaper and a compression library into the image.
 *
 * The second: the browser can print to PDF. A receipt is a one-page
 * document, and "print this page" produces exactly the PDF the subscriber
 * wanted — with the subscriber's own print settings, their own paper size,
 * and their own "save as PDF" button.
 *
 * The third: an HTML receipt is searchable, selectable and readable on a
 * phone, which a PDF of a receipt often is not.
 *
 * So the receipt is a clean, printable HTML document, with a print
 * stylesheet that removes the navigation and the buttons. The subscriber
 * presses print, and gets a PDF.
 *
 * THE IDOR QUESTION
 *
 * The invoice id comes from the browser, so it is untrusted. It is never
 * used on its own: the lookup is scoped to the tenant AND the customer id
 * from the session. An invoice belonging to somebody else is simply not
 * found.
 *
 * This endpoint is PUBLIC — it is reached from an email, where there is
 * no session. So it authenticates with a TOKEN instead.
 *
 * The token is a signed, expiring reference to one invoice. It is not the
 * invoice's id and it is not guessable: it is an HMAC over the invoice id,
 * the tenant and an expiry, signed with the platform's encryption key.
 * Without the key it cannot be forged, and it expires.
 */

import { withTenant } from "@/lib/db";
import { portalApiSession } from "@/lib/portal/session";
import { formatMoney } from "@/lib/analytics";
import {
  tenantFromReceiptToken,
  verifyReceiptToken,
} from "@/lib/portal/receipt";

export const dynamic = "force-dynamic";

/**
 * The receipt.
 *
 * Rendered as a self-contained HTML document with its own styles, because
 * it has to print correctly on its own — outside the portal's layout,
 * without the navigation, on a page the subscriber might save.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const invoiceId = url.searchParams.get("invoice");
  const token = url.searchParams.get("token");

  if (!invoiceId || !token) {
    return new Response("That receipt link is not valid.", {
      status: 400,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  // Two ways in: a signed link from an email, or a signed-in subscriber
  // asking for their own receipt.
  const session = await portalApiSession();
  let tenantId: string | null = null;
  let customerId: string | null = null;

  if (session) {
    tenantId = session.tenantId;
    customerId = session.customerId;
  } else {
    // The token encodes the tenant, so the tenant can be established
    // without a session — and then the token is checked against it.
    // The tenant is CONFIRMED by the signature check, not trusted from
    // the token.
    tenantId = tenantFromReceiptToken(token);
  }

  if (!tenantId) {
    return new Response("That receipt link is not valid.", {
      status: 400,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  if (!session) {
    const check = verifyReceiptToken(token, invoiceId, tenantId);
    if (!check.ok) {
      return new Response(check.reason ?? "That receipt link is not valid.", {
        status: 403,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
  }

  const invoice = await withTenant(tenantId, async (tx) => {
    return tx.invoice.findFirst({
      where: {
        id: invoiceId,
        tenantId,
        // A signed-in subscriber may only see their own invoices. A
        // token holder has already been proven to have a valid link for
        // THIS invoice, so the customer filter is not applied for them.
        ...(customerId ? { customerId } : {}),
      },
      include: {
        customer: { select: { fullName: true, accountNumber: true, phone: true } },
        tenant: { select: { name: true, kraPin: true } },
      },
    });
  });

  if (!invoice) {
    return new Response("That invoice could not be found.", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  const lines = Array.isArray(invoice.lines)
    ? (invoice.lines as Array<Record<string, unknown>>)
    : [];

  const payment = await withTenant(tenantId, async (tx) =>
    tx.paymentIntent.findFirst({
      where: {
        tenantId,
        customerId: invoice.customerId,
        status: "success",
        metadata: { path: ["invoiceId"], equals: invoice.id },
      },
      orderBy: { settledAt: "desc" },
      select: { mpesaReceiptNumber: true, settledAt: true },
    }),
  );

  const html = renderReceipt({
    invoice: {
      number: invoice.number,
      status: invoice.status,
      issuedAt: invoice.issuedAt,
      dueAt: invoice.dueAt,
      paidAt: invoice.paidAt,
      subtotalMinor: invoice.subtotalMinor,
      vatMinor: invoice.vatMinor,
      totalMinor: invoice.totalMinor,
      currency: invoice.currency,
      lines,
    },
    customer: invoice.customer,
    operator: invoice.tenant,
    receiptNumber: payment?.mpesaReceiptNumber ?? null,
    settledAt: payment?.settledAt ?? null,
  });

  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      // Never cached. It is a financial document.
      "cache-control": "no-store, no-cache, must-revalidate, private",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
    },
  });
}

/**
 * Render the receipt as a standalone HTML document.
 *
 * The styles are inline and the page is self-contained, because a
 * receipt is something a subscriber SAVES. A document that depends on a
 * stylesheet from the server is a document that breaks the moment the
 * server is down, and a receipt is exactly the thing somebody needs when
 * the server is not.
 */
function renderReceipt(params: {
  invoice: {
    number: string;
    status: string;
    issuedAt: Date;
    dueAt: Date;
    paidAt: Date | null;
    subtotalMinor: bigint;
    vatMinor: bigint;
    totalMinor: bigint;
    currency: string;
    lines: Array<Record<string, unknown>>;
  };
  customer: { fullName: string; accountNumber: string; phone: string | null };
  operator: { name: string; kraPin: string | null };
  receiptNumber: string | null;
  settledAt: Date | null;
}): string {
  const { invoice, customer, operator, receiptNumber, settledAt } = params;

  const date = (value: Date) => value.toISOString().slice(0, 10);
  const money = (value: bigint) => formatMoney(value, invoice.currency);

  const lineRows = invoice.lines
    .map((line) => {
      const description = String(line.description ?? line.name ?? "Subscription");
      const quantity = String(line.quantity ?? "1");
      const amount = String(line.amountMinor ?? line.totalMinor ?? "0");

      return `<tr>
        <td>${escapeHtml(description)}</td>
        <td class="num">${escapeHtml(quantity)}</td>
        <td class="num">${escapeHtml(money(BigInt(amount || "0")))}</td>
      </tr>`;
    })
    .join("\n");

  const paid = invoice.status === "paid";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Receipt ${escapeHtml(invoice.number)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 32px 20px;
    background: #F7F5F0;
    color: #0C1013;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    font-size: 14px;
    line-height: 1.55;
  }
  .sheet {
    max-width: 720px;
    margin: 0 auto;
    background: #FFFFFF;
    border: 1px solid #E6E1D6;
    border-radius: 12px;
    padding: 36px;
  }
  header { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; }
  h1 { font-size: 22px; margin: 0 0 4px; letter-spacing: -0.01em; }
  .muted { color: #5A6470; }
  .small { font-size: 12px; }
  .badge {
    display: inline-block; padding: 4px 10px; border-radius: 999px;
    font-size: 12px; font-weight: 600;
  }
  .badge.paid { background: #EDF5F1; color: #1F6F5C; }
  .badge.unpaid { background: #FAF1EA; color: #A85B31; }
  table { width: 100%; border-collapse: collapse; margin: 28px 0 0; }
  th {
    text-align: left; font-size: 11px; letter-spacing: .09em; text-transform: uppercase;
    color: #8A8F98; font-weight: 600; padding: 0 0 8px; border-bottom: 1px solid #E6E1D6;
  }
  td { padding: 10px 0; border-bottom: 1px solid #F2EFE8; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .totals { margin-top: 20px; margin-left: auto; width: 280px; }
  .totals div { display: flex; justify-content: space-between; padding: 5px 0; }
  .totals .grand {
    border-top: 1px solid #E6E1D6; margin-top: 8px; padding-top: 12px;
    font-weight: 700; font-size: 16px;
  }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 18px 32px; margin-top: 28px; }
  .meta dt { font-size: 11px; letter-spacing: .09em; text-transform: uppercase; color: #8A8F98; }
  .meta dd { margin: 3px 0 0; }
  footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #E6E1D6; }
  .actions { max-width: 720px; margin: 16px auto 0; text-align: center; }
  button {
    font: inherit; padding: 10px 20px; border-radius: 8px; cursor: pointer;
    border: 1px solid #1F6F5C; background: #1F6F5C; color: #FFFFFF;
  }
  @media print {
    body { background: #FFFFFF; padding: 0; }
    .sheet { border: 0; border-radius: 0; padding: 0; max-width: none; }
    .actions { display: none; }
  }
</style>
</head>
<body>
  <div class="sheet">
    <header>
      <div>
        <h1>${escapeHtml(operator.name)}</h1>
        <div class="muted small">Receipt ${escapeHtml(invoice.number)}</div>
        ${operator.kraPin ? `<div class="muted small">KRA PIN ${escapeHtml(operator.kraPin)}</div>` : ""}
      </div>
      <div style="text-align:right">
        <span class="badge ${paid ? "paid" : "unpaid"}">${paid ? "PAID" : escapeHtml(invoice.status.toUpperCase())}</span>
        <div class="muted small" style="margin-top:6px">Issued ${date(invoice.issuedAt)}</div>
      </div>
    </header>

    <dl class="meta">
      <div>
        <dt>Billed to</dt>
        <dd>${escapeHtml(customer.fullName)}</dd>
        <dd class="muted small">Account ${escapeHtml(customer.accountNumber)}</dd>
        ${customer.phone ? `<dd class="muted small">${escapeHtml(customer.phone)}</dd>` : ""}
      </div>
      <div>
        <dt>Period</dt>
        <dd>Due ${date(invoice.dueAt)}</dd>
        ${invoice.paidAt ? `<dd class="muted small">Paid ${date(invoice.paidAt)}</dd>` : ""}
        ${receiptNumber ? `<dd class="muted small">M-Pesa receipt ${escapeHtml(receiptNumber)}</dd>` : ""}
        ${settledAt ? `<dd class="muted small">Settled ${date(settledAt)}</dd>` : ""}
      </div>
    </dl>

    <table>
      <thead>
        <tr><th>Description</th><th class="num">Qty</th><th class="num">Amount</th></tr>
      </thead>
      <tbody>
        ${lineRows || '<tr><td colspan="3" class="muted">No line items recorded.</td></tr>'}
      </tbody>
    </table>

    <div class="totals">
      <div><span class="muted">Subtotal</span><span>${money(invoice.subtotalMinor)}</span></div>
      <div><span class="muted">VAT</span><span>${money(invoice.vatMinor)}</span></div>
      <div class="grand"><span>Total</span><span>${money(invoice.totalMinor)}</span></div>
    </div>

    <footer class="muted small">
      Thank you for your business. Keep this receipt for your records.
    </footer>
  </div>

  <div class="actions">
    <button type="button" onclick="window.print()">Print or save as PDF</button>
  </div>
</body>
</html>`;
}

/**
 * Escape text for HTML.
 *
 * A subscriber's name and a plan's description are operator-supplied, but
 * they are still untrusted text going into a document somebody might
 * open in a browser, and an unescaped `<` in a name would break the
 * document.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
