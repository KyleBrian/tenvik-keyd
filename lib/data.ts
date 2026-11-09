/**
 * Server-side data access.
 *
 * Every read goes through withTenant(), which sets the transaction-local
 * tenant context that the row-level security policies require. There is no
 * code path that reads business data without it.
 */

import { getPrisma, withTenant } from "./db";
import { buildOverview, toSubscriptionSnapshot } from "./analytics";
import type { StaffSession } from "./auth";

export async function getOverview(session: StaffSession) {
  return withTenant(session.tenantId, async (tx) => {
    const now = new Date();

    const [subs, invoices, payments] = await Promise.all([
      tx.subscription.findMany({
        include: { plan: true },
      }),
      tx.invoice.findMany({
        where: { status: { not: "void" } },
      }),
      tx.paymentIntent.findMany({
        where: { status: { in: ["success", "reversed"] } },
      }),
    ]);

    return buildOverview({
      subscriptions: subs.map((s) =>
        toSubscriptionSnapshot({
          id: s.id,
          status: s.status,
          priceMinor: s.plan.priceMinor,
          cycleAnchor: s.cycleAnchor,
          endedAt: s.endedAt,
          isTrial: s.isTrial,
          planName: s.plan.name,
        }),
      ),
      invoices: invoices.map((i) => ({
        amountMinor: i.totalMinor,
        dueAt: i.dueAt,
        paid: i.status === "paid",
      })),
      payments: payments.map((p) => ({
        amountMinor: p.amountMinor,
        paidAt: p.settledAt ?? p.createdAt,
        reversed: p.status === "reversed",
      })),
      now,
    });
  });
}

export async function getSubscriberCounts(session: StaffSession) {
  return withTenant(session.tenantId, async (tx) => {
    const [total, trials, suspended, expiringSoon] = await Promise.all([
      tx.subscription.count(),
      tx.subscription.count({ where: { isTrial: true } }),
      tx.subscription.count({
        where: { status: { in: ["suspended", "expired"] } },
      }),
      tx.subscription.count({
        where: {
          currentPeriodEnd: {
            gte: new Date(),
            lte: new Date(Date.now() + 7 * 86400000),
          },
        },
      }),
    ]);
    return { total, trials, suspended, expiringSoon };
  });
}

export async function getNetworkStatus(session: StaffSession) {
  return withTenant(session.tenantId, async (tx) => {
    const [devices, liveSessions, openTickets, routers] = await Promise.all([
      tx.nasDevice.count({ where: { isActive: true } }),
      tx.usageRollup.count(),
      tx.ticket.count({ where: { status: { in: ["open", "in_progress"] } } }),
      // The routers themselves, so the dashboard can show what was saved
      // rather than only how many there are. An operator who wired a router
      // wants to see it there, wired, with the time it was last checked.
      tx.nasDevice.findMany({
        where: { isActive: true },
        select: {
          id: true,
          nasName: true,
          ipAddress: true,
          wiringStatus: true,
          lastVerifiedAt: true,
        },
        orderBy: { nasName: "asc" },
      }),
    ]);
    return { devices, liveSessions, openTickets, routers };
  });
}

export async function listPlans(session: StaffSession) {
  return withTenant(session.tenantId, (tx) =>
    tx.plan.findMany({
      orderBy: { priceMinor: "asc" },
      include: { _count: { select: { subscriptions: true } } },
    }),
  );
}

export async function listSubscribers(session: StaffSession, limit = 100) {
  return withTenant(session.tenantId, (tx) =>
    tx.subscription.findMany({
      take: limit,
      orderBy: { updatedAt: "desc" },
      include: {
        customer: true,
        plan: true,
      },
    }),
  );
}

export async function getSubscriber(session: StaffSession, id: string) {
  return withTenant(session.tenantId, (tx) =>
    tx.subscription.findFirst({
      where: { id },
      include: {
        customer: true,
        plan: true,
      },
    }),
  );
}

export async function listNasDevices(session: StaffSession) {
  // The columns are selected rather than filtered out afterwards, and the
  // two secret columns are reduced to booleans inside this function. The
  // encrypted value never leaves it, so it cannot reach the page through a
  // spread, a serialised prop, a debug dump, or a future edit to the table.
  //
  // An operator needs to know that a credential exists. They have no reason
  // to be able to read one back out of the platform.
  const devices = await withTenant(session.tenantId, (tx) =>
    tx.nasDevice.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        nasName: true,
        shortName: true,
        vendor: true,
        ipAddress: true,
        coaPort: true,
        isActive: true,
        wiringStatus: true,
        lastVerifiedAt: true,
        radiusServerIp: true,
        routerUsername: true,
        radiusSecret: true,
        routerPassword: true,
        hotspotPortal: true,
      },
    }),
  );

  return devices.map((d) => ({
    id: d.id,
    name: d.name,
    nasName: d.nasName,
    shortName: d.shortName,
    vendor: d.vendor,
    ipAddress: d.ipAddress,
    coaPort: d.coaPort,
    isActive: d.isActive,
    wiringStatus: d.wiringStatus,
    lastVerifiedAt: d.lastVerifiedAt,
    radiusServerIp: d.radiusServerIp,
    routerUsername: d.routerUsername,
    hasRouterPassword: Boolean(d.routerPassword),
    hasRadiusSecret: Boolean(d.radiusSecret),
    hotspotPortal: d.hotspotPortal,
  }));
}

export async function listEquipment(session: StaffSession) {
  return withTenant(session.tenantId, (tx) =>
    tx.equipment.findMany({ orderBy: { name: "asc" } }),
  );
}

export async function listIpPools(session: StaffSession) {
  return withTenant(session.tenantId, (tx) =>
    tx.ipPool.findMany({ orderBy: { name: "asc" } }),
  );
}

export async function listTickets(session: StaffSession) {
  return withTenant(session.tenantId, (tx) =>
    tx.ticket.findMany({
      orderBy: { createdAt: "desc" },
      include: { customer: true },
    }),
  );
}

export async function listVouchers(session: StaffSession) {
  return withTenant(session.tenantId, (tx) =>
    tx.voucher.findMany({
      orderBy: { createdAt: "desc" },
      include: { plan: true },
      take: 100,
    }),
  );
}

/**
 * The sites this operator runs.
 *
 * A site is a place: a town, an estate, a building. It is what makes
 * "the service in Westlands is down" a sentence the platform can say, and
 * what makes the subscriber form's site picker possible.
 */
export async function listSites(session: StaffSession) {
  return withTenant(session.tenantId, (tx) =>
    tx.site.findMany({
      where: { tenantId: session.tenantId },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        code: true,
        region: true,
        isActive: true,
      },
    }),
  );
}

export async function listPayments(session: StaffSession, limit = 100) {
  return withTenant(session.tenantId, (tx) =>
    tx.paymentIntent.findMany({
      orderBy: { createdAt: "desc" },
      take: limit,
      include: { customer: true },
    }),
  );
}

export async function listSubscriptions(session: StaffSession) {
  return withTenant(session.tenantId, (tx) =>
    tx.subscription.findMany({
      orderBy: { currentPeriodEnd: "asc" },
      include: { customer: true, plan: true },
      take: 200,
    }),
  );
}

export { getPrisma };
