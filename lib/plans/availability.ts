export type PackageAccessType = "pppoe" | "hotspot";

export interface PackageAvailability {
  recurringEnabled: boolean;
  prepaidEnabled: boolean;
  supportsPppoe: boolean;
  supportsHotspot: boolean;
}

/** Whether the package's network contract supports the requested access method. */
export function supportsPackageAccess(
  plan: PackageAvailability,
  accessType: PackageAccessType,
): boolean {
  return accessType === "hotspot" ? plan.supportsHotspot : plan.supportsPppoe;
}

/** Whether a package can start a recurring service over the requested access method. */
export function canCreateRecurringSubscription(
  plan: PackageAvailability,
  accessType: PackageAccessType,
): boolean {
  return plan.recurringEnabled && supportsPackageAccess(plan, accessType);
}

/** Whether a package can be issued as a prepaid voucher over the requested access method. */
export function canIssuePrepaidVoucher(
  plan: PackageAvailability,
  accessType: PackageAccessType,
): boolean {
  return plan.prepaidEnabled && supportsPackageAccess(plan, accessType);
}

/** Whether a prepaid HotSpot offer is eligible for the customer portal shelf. */
export function canPublishHotspotOffer(
  plan: PackageAvailability & { isHotspot: boolean; isActive: boolean },
): boolean {
  return plan.isActive && plan.isHotspot && canIssuePrepaidVoucher(plan, "hotspot");
}
