/**
 * Printing and exporting a batch of vouchers.
 *
 * The counter sells codes off a sheet, and the platform used to return
 * the codes once as text and nothing else. So the operator had to copy
 * them onto a sheet by hand — a hundred chances to introduce a typo, and
 * a typo on a voucher means a customer who cannot connect.
 *
 * This endpoint prints the sheet.
 */

import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  vouchersCsv,
  voucherSheet,
  vouchersForBatch,
  vouchersForBatchId,
} from "@/lib/billing/voucher-print";

export const dynamic = "force-dynamic";

/**
 * Print or export a batch.
 *
 * `?format=sheet` for the printable document, `?format=csv` for the
 * spreadsheet.
 *
 * Prefer a persistent batch ID so the operator can reprint after leaving
 * the generation screen. Explicit voucher IDs remain supported for older
 * batches created before persistent series were introduced.
 */
export async function GET(request: Request) {
  const auth = await apiPermission("manageSubscribers");
  if (!auth.ok) {
    return json({ error: auth.error }, { status: auth.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: auth.session.tenantId,
  });
  if (limited) return limited;

  const url = new URL(request.url);
  const format = url.searchParams.get("format") ?? "sheet";
  const batchId = url.searchParams.get("batchId");
  const ids = (url.searchParams.get("ids") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id.length > 0)
    .slice(0, 500);

  if (
    (batchId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(batchId)) ||
    (batchId && ids.length > 0) ||
    (!batchId && ids.length === 0)
  ) {
    return json(
      {
        error: "invalid_request",
        message: "Provide one valid batchId or a list of voucher ids",
      },
      { status: 400 },
    );
  }

  const vouchers = batchId
    ? await vouchersForBatchId(auth.session.tenantId, batchId)
    : await vouchersForBatch(auth.session.tenantId, ids);

  if (vouchers.length === 0) {
    return json(
      {
        error: "not_found",
        message: "None of those vouchers exist",
      },
      { status: 404 },
    );
  }

  if (format === "csv") {
    const csv = vouchersCsv(vouchers);

    return new Response(csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="tenvik-vouchers.csv"`,
        "cache-control": "no-store",
      },
    });
  }

  const html = voucherSheet({
    vouchers,
    operatorName: auth.session.tenantName,
    supportPhone: process.env.SUPPORT_PHONE ?? null,
  });

  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store, no-cache, must-revalidate, private",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
    },
  });
}
