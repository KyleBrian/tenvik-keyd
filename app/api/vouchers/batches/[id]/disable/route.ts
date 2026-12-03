import { NextResponse } from "next/server";
import { z } from "zod";
import { apiPermission } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import { json } from "@/lib/http";
import { voucherBatchDisableWhere } from "@/lib/billing/voucher-batch-policy";

export const dynamic = "force-dynamic";

/**
 * Withdraw the unsold stock in one voucher batch.
 *
 * Redeemed codes are customer service records, and expired codes are
 * historical stock. Neither is rewritten. The status predicate is part of
 * the UPDATE itself so a code redeemed concurrently cannot be disabled.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await apiPermission("manageSubscribers");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await params;
  const parsedId = z.string().uuid().safeParse(id);
  if (!parsedId.success) {
    return json({ error: "That voucher batch ID is invalid." }, { status: 400 });
  }

  const now = new Date();
  const result = await withTenant(auth.session.tenantId, async (tx) => {
    const batch = await tx.voucherBatch.findFirst({
      where: { id: parsedId.data, tenantId: auth.session.tenantId },
      select: { id: true, name: true },
    });
    if (!batch) return { kind: "missing" as const };

    const updated = await tx.voucher.updateMany({
      where: voucherBatchDisableWhere(auth.session.tenantId, batch.id, now),
      data: { status: "disabled" },
    });

    return {
      kind: "updated" as const,
      batchId: batch.id,
      batchName: batch.name,
      disabledCount: updated.count,
    };
  });

  if (result.kind === "missing") {
    return json({ error: "That voucher batch does not exist." }, { status: 404 });
  }

  if (result.disabledCount > 0) {
    await audit(
      auditContext(auth.session, req),
      "voucher.batch_disabled",
      "voucher_batch",
      result.batchId,
      {
        after: {
          batchName: result.batchName,
          disabledCount: result.disabledCount,
          rule: "unused and not expired vouchers only",
        },
      },
    );
  }

  return json({
    ok: true,
    batchId: result.batchId,
    disabledCount: result.disabledCount,
    message:
      result.disabledCount > 0
        ? `${result.disabledCount} unused voucher(s) disabled.`
        : "No unused, unexpired vouchers remained in this batch.",
  });
}
