import type { PermissionName } from "@/lib/auth";

/**
 * Platform-level permission boundary applied before role permissions.
 * Android may use read-only network views, but it must never mutate
 * infrastructure through staff-session API endpoints.
 */
export function isPlatformPermissionAllowed(
  platform: string,
  permission: PermissionName,
): boolean {
  return !(platform === "android" && permission === "manageNetwork");
}
