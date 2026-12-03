/**
 * The only voucher rows that a batch withdrawal may change.
 *
 * Keep this selector shared with tests: redeemed vouchers are customer
 * service history, and expired vouchers are already unavailable stock.
 */
export function voucherBatchDisableWhere(
  tenantId: string,
  batchId: string,
  now: Date,
) {
  return {
    tenantId,
    batchId,
    status: "unused" as const,
    expiresAt: { gt: now },
  };
}
