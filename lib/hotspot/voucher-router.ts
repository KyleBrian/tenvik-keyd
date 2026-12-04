export type VoucherRouterScope =
  | { ok: true; routerId: string | null }
  | { ok: false; error: string };

/** Resolve a requested router without allowing a voucher batch's NAS scope to be overridden. */
export function selectVoucherRouterId(
  requestedRouterId: string | null | undefined,
  batchRouterId: string | null | undefined,
): VoucherRouterScope {
  const requested = requestedRouterId?.trim() || null;
  const batch = batchRouterId?.trim() || null;
  if (requested && batch && requested !== batch) {
    return { ok: false, error: "this voucher series is restricted to a different router" };
  }
  return { ok: true, routerId: batch ?? requested };
}
