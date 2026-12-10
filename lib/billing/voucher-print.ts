/**
 * Printing a batch of vouchers.
 *
 * THE PRODUCT FEATURE THIS ENABLES
 *
 * The counter sells codes off a printed sheet. The platform returned the
 * codes once, as text, and nothing else — so the operator had to copy
 * them onto a sheet by hand, or print them from a screen.
 *
 * Copying a hundred codes by hand is a hundred chances to introduce a
 * typo, and a typo on a voucher means a customer who cannot connect and
 * an operator refunding it. So the platform prints the sheet.
 *
 * TWO OUTPUTS, FOR TWO DIFFERENT JOBS
 *
 *   THE PRINTABLE SHEET — for the counter. A grid of tear-off cards,
 *   each with the code, the plan and the price, laid out so a sheet
 *   goes through a printer and comes out usable.
 *
 *   THE CSV — for the operator's own records, and for loading into
 *   something else. One code per row with everything about it.
 *
 * WHY NOT A PDF LIBRARY
 *
 * The same reason the receipt is HTML rather than a PDF: a native PDF
 * renderer brings a font subsetter and a compression library into the
 * image, and the browser's own print dialog produces the PDF the operator
 * wanted — with their printer's settings, their paper size and their
 * "save as PDF" button.
 *
 * So the sheet is a self-contained HTML document with a print stylesheet.
 * The operator presses print, and gets a sheet.
 *
 * THE CSV AND THE FORMULA INJECTION
 *
 * A spreadsheet treats a cell starting with `=`, `+`, `-` or `@` as a
 * formula. The plan name is operator-supplied, so it can start with any
 * of those — and a voucher sheet whose plan name is a formula is an
 * attack on whoever opens it.
 *
 * So the cells are guarded.
 */

import { withTenant } from "@/lib/db";
import { decryptSecret, secretContext } from "@/lib/crypto";
import { formatMoney } from "@/lib/analytics";

/**
 * A voucher, as the sheet shows it.
 */
export interface PrintableVoucher {
  code: string;
  planName: string;
  priceMinor: bigint;
  currency: string;
  expiresAt: Date;
  status: string;
  usedAt: Date | null;
}

/**
 * The vouchers in a batch, in the order they were created.
 */
export async function vouchersForBatch(
  tenantId: string,
  ids: string[],
): Promise<PrintableVoucher[]> {
  if (ids.length === 0) return [];

  return withTenant(tenantId, (tx) =>
    tx.voucher.findMany({
      where: {
        tenantId,
        id: { in: ids },
        status: "unused",
        expiresAt: { gt: new Date() },
      },
      select: {
        id: true,
        code: true,
        codeEncrypted: true,
        priceMinor: true,
        currency: true,
        expiresAt: true,
        status: true,
        usedAt: true,
        plan: { select: { name: true } },
      },
    }),
  ).then((rows) =>
    rows.map((row) => ({
      code: row.codeEncrypted
        ? decryptSecret(row.codeEncrypted, {
            context: secretContext(`${tenantId}:${row.id}`, "voucher_code"),
          })
        : row.code,
      planName: row.plan.name,
      priceMinor: row.priceMinor,
      currency: row.currency,
      expiresAt: row.expiresAt,
      status: row.status,
      usedAt: row.usedAt,
    })),
  );
}

/**
 * Retrieve a persistent voucher series by its tenant-scoped batch ID.
 * This is what makes reprinting possible after the generation screen closes.
 */
export async function vouchersForBatchId(
  tenantId: string,
  batchId: string,
): Promise<PrintableVoucher[]> {
  return withTenant(tenantId, (tx) =>
    tx.voucher.findMany({
      where: {
        tenantId,
        batchId,
        status: "unused",
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        code: true,
        codeEncrypted: true,
        priceMinor: true,
        currency: true,
        expiresAt: true,
        status: true,
        usedAt: true,
        plan: { select: { name: true } },
      },
    }),
  ).then((rows) =>
    rows.map((row) => ({
      code: row.codeEncrypted
        ? decryptSecret(row.codeEncrypted, {
            context: secretContext(`${tenantId}:${row.id}`, "voucher_code"),
          })
        : row.code,
      planName: row.plan.name,
      priceMinor: row.priceMinor,
      currency: row.currency,
      expiresAt: row.expiresAt,
      status: row.status,
      usedAt: row.usedAt,
    })),
  );
}

/**
 * Retrieve a persistent voucher series by its tenant-scoped batch ID.
 * This is what makes reprinting possible after the generation screen closes.
 */
export async function vouchersForBatchId(
  tenantId: string,
  batchId: string,
): Promise<PrintableVoucher[]> {
  return withTenant(tenantId, (tx) =>
    tx.voucher.findMany({
      where: {
        tenantId,
        batchId,
        status: "unused",
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "asc" },
      select: {
        code: true,
        priceMinor: true,
        currency: true,
        expiresAt: true,
        status: true,
        usedAt: true,
        plan: { select: { name: true } },
      },
    }),
  ).then((rows) =>
    rows.map((row) => ({
      code: row.code,
      planName: row.plan.name,
      priceMinor: row.priceMinor,
      currency: row.currency,
      expiresAt: row.expiresAt,
      status: row.status,
      usedAt: row.usedAt,
    })),
  );
}

/**
 * The CSV for a batch.
 *
 * One row per voucher, with everything about it: the code, the plan, the
 * price, the expiry and whether it has been used.
 */
export function vouchersCsv(vouchers: PrintableVoucher[]): string {
  const headers = [
    "code",
    "plan",
    "price_minor",
    "currency",
    "expires_at",
    "status",
    "used_at",
  ];

  const lines = [headers.join(",")];

  for (const voucher of vouchers) {
    lines.push(
      [
        voucher.code,
        voucher.planName,
        voucher.priceMinor.toString(),
        voucher.currency,
        voucher.expiresAt.toISOString(),
        voucher.status,
        voucher.usedAt ? voucher.usedAt.toISOString() : "",
      ]
        .map(csvCell)
        .join(","),
    );
  }

  return lines.join("\n");
}

/**
 * Spreadsheet applications may evaluate formula-like cells after removing
 * CSV quoting. Prefix dangerous values with an apostrophe before escaping;
 * quoting alone is not a formula-injection defence. Check after leading
 * whitespace/control characters, including tabs and line breaks.
 */
export function csvCell(value: string): string {
  const formulaCandidate = value.replace(/^[\s\uFEFF\u200B]+/u, "");
  const safeValue = /^[=+\-@]/u.test(formulaCandidate) ? `'${value}` : value;

  if (/[",\n\r]/.test(safeValue)) {
    return `"${safeValue.replace(/"/g, '""')}"`;
  }

  return safeValue;
}

/**
 * The printable sheet.
 *
 * A self-contained HTML document with a grid of tear-off cards. Each
 * card carries the code, the plan, the price and the expiry, and a
 * dashed cut line between the cards so the operator can tear them along
 * it.
 *
 * The styling is inline and the document depends on nothing, because a
 * sheet that needs the server to render correctly is a sheet that fails
 * at the counter.
 */
export function voucherSheet(params: {
  vouchers: PrintableVoucher[];
  operatorName: string;
  supportPhone?: string | null;
}): string {
  const { vouchers, operatorName } = params;

  const cards = vouchers
    .map((voucher) => {
      const expiry = voucher.expiresAt.toISOString().slice(0, 10);

      return `<article class="card">
  <header>
    <span class="plan">${escapeHtml(voucher.planName)}</span>
    <span class="price">${escapeHtml(formatMoney(voucher.priceMinor, voucher.currency))}</span>
  </header>
  <div class="code">${escapeHtml(voucher.code)}</div>
  <footer>
    <span>Expires ${escapeHtml(expiry)}</span>
    <span>${escapeHtml(operatorName)}</span>
  </footer>
</article>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Voucher sheet — ${escapeHtml(operatorName)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 16px;
    background: #FFFFFF; color: #0C1013;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    font-size: 12px; line-height: 1.4;
  }
  .bar {
    display: flex; justify-content: space-between; align-items: baseline;
    margin-bottom: 14px; padding-bottom: 10px; border-bottom: 1px solid #E6E1D6;
  }
  .bar h1 { font-size: 15px; margin: 0; }
  .bar p { margin: 0; color: #5A6470; font-size: 12px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0; }
  .card {
    border: 1px dashed #C9CFD6;
    padding: 12px 14px;
    break-inside: avoid; page-break-inside: avoid;
  }
  .card header { display: flex; justify-content: space-between; gap: 10px; align-items: baseline; }
  .plan { font-weight: 600; }
  .price { font-variant-numeric: tabular-nums; color: #1F6F5C; font-weight: 600; }
  .code {
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 17px; letter-spacing: 2px; font-weight: 500;
    margin: 9px 0 7px;
  }
  .card footer { display: flex; justify-content: space-between; color: #8A8F98; font-size: 10px; }
  .actions { margin: 14px 0 0; text-align: center; }
  button {
    font: inherit; font-size: 13px; padding: 8px 18px; border-radius: 8px; cursor: pointer;
    border: 1px solid #1F6F5C; background: #1F6F5C; color: #FFFFFF;
  }
  @media print {
    body { padding: 0; }
    .actions { display: none; }
    /* A4, and each card is a fixed height so a page holds a whole
       number of rows rather than a partial one. */
    @page { size: A4 portrait; margin: 10mm; }
    .grid { grid-template-columns: repeat(3, 1fr); }
    .card { min-height: 26mm; }
  }
</style>
</head>
<body>
  <div class="bar">
    <div>
      <h1>Hotspot vouchers</h1>
      <p>${vouchers.length} voucher${vouchers.length === 1 ? "" : "s"} — ${escapeHtml(operatorName)}</p>
    </div>
    <p>${escapeHtml(params.supportPhone ?? "")}</p>
  </div>

  <div class="grid">
${cards}
  </div>

  <div class="actions">
    <button type="button" onclick="window.print()">Print the sheet</button>
  </div>
</body>
</html>`;
}

/**
 * Escape text for HTML.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
