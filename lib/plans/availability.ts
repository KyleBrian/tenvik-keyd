export type PackageAccessType = "pppoe" | "hotspot";

export interface PackageAvailability {
  recurringEnabled: boolean;
  prepaidEnabled: boolean;
  supportsPppoe: boolean;
  supportsHotspot: boolean;
}

/** Whether a package can start a recurring service over the requested access method. */
export function canCreateRecurringSubscription(
  plan: PackageAvailability,
  accessType: PackageAccessType,
): boolean {
  return plan.recurringEnabled &&
    (accessType === "hotspot" ? plan.supportsHotspot : plan.supportsPppoe);
}

/** Whether a package can be issued as a prepaid voucher over the requested access method. */
export function canIssuePrepaidVoucher(
  plan: PackageAvailability,
  accessType: PackageAccessType,
): boolean {
  return plan.prepaidEnabled &&
    (accessType === "hotspot" ? plan.supportsHotspot : plan.supportsPppoe);
}

/** Whether a prepaid HotSpot offer is eligible for the customer portal shelf. */
export function canPublishHotspotOffer(
  plan: PackageAvailability & { isHotspot: boolean; isActive: boolean },
): boolean {
  return plan.isActive && plan.isHotspot && canIssuePrepaidVoucher(plan, "hotspot");
}
