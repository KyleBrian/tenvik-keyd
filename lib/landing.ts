import { withTenant } from "./db";

/**
 * Where an operator lands after signing in.
 *
 * The order matters. An ISP that has no router wired has nothing to bill
 * against, so the FIRST thing a new operator should see is the step that
 * connects the router — not an empty dashboard with four zeroes on it.
 *
 * Once a router is registered, the dashboard is the right landing place,
 * because from then on the dashboard is where the work happens.
 *
 * The check is deliberately cheap: one count on an indexed column, and it
 * never throws — a failed count sends the operator to the dashboard, which
 * renders its own error state, rather than trapping them on a setup step
 * they may already have finished.
 */
export async function landingFor(
  tenantId: string,
): Promise<"/dashboard/network" | "/dashboard"> {
  try {
    const routers = await withTenant(tenantId, (tx) =>
      tx.nasDevice.count({ where: { isActive: true } }),
    );
    return routers > 0 ? "/dashboard" : "/dashboard/network";
  } catch {
    return "/dashboard";
  }
}
