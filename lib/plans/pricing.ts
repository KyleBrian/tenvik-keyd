export type PackageSalesChannel = "recurring" | "prepaid";

export interface PackagePrice {
  priceMinor: bigint;
  prepaidPriceMinor?: bigint | null;
}

/**
 * Resolve the price for a commercial path.
 * Legacy packages have no prepaid override, so prepaid sales retain the
 * original package price until the operator explicitly sets a separate one.
 */
export function priceForSalesChannel(
  plan: PackagePrice,
  channel: PackageSalesChannel,
): bigint {
  return channel === "prepaid"
    ? plan.prepaidPriceMinor ?? plan.priceMinor
    : plan.priceMinor;
}
