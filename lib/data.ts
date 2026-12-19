/**
 * Server-side data access.
 *
 * Every read goes through withTenant(), which sets the transaction-local
 * tenant context that the row-level security policies require. There is no
 * code path that reads business data without it.
 */

import { getPrisma, withTenant } from "./db";
import { buildOverview, toSubscriptionSnapshot } from "./analytics";
import { effectiveVoucherStatus } from "./billing/vouchers";
import type { StaffSession } from "./auth";
import { supportsAccessAccountReconcile } from "./network/connector/access-account";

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
        amountPaidMinor: i.amountPaidMinor,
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
      // Defence in depth: never depend on RLS alone for the operator's
      // catalogue. The page must only ever receive this session's plans.
      where: { tenantId: session.tenantId },
      orderBy: { priceMinor: "asc" },
      include: { _count: { select: { subscriptions: true, vouchers: true } } },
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
        // The site, so the list can say which town each subscriber is in
        // without the operator joining it up themselves.
        site: { select: { id: true, name: true, code: true, region: true } },
      },
    }),
  );
}

/**
 * Everything the subscriber metrics need, in one tenant-scoped read.
 *
 * The metrics are asked for together and answered together: an operator
 * opening the page wants the whole picture, and five round trips to the
 * database is five chances for the numbers to be taken at different
 * moments and disagree with each other.
 */
export async function subscriberFacts(session: StaffSession) {
  return withTenant(session.tenantId, async (tx) => {
    const now = new Date();
    const liveSince = new Date(now.getTime() - 6 * 60 * 60 * 1000);

    const [subs, sessions, live, payments] = await Promise.all([
      tx.subscription.findMany({
        include: { customer: true, plan: true },
        orderBy: { radiusUsername: "asc" },
      }),
      // The session history, rolled up per subscriber.
      tx.networkSessionLog.groupBy({
        by: ["subscriberId"],
        where: { subscriberId: { not: null } },
        _count: { _all: true },
        _max: { startedAt: true },
        _sum: { bytesIn: true, bytesOut: true },
      }),
      // The sessions that are alive right now.
      tx.networkSessionLog.findMany({
        where: {
          subscriberId: { not: null },
          endedAt: null,
          startedAt: { gte: liveSince },
        },
        select: {
          subscriberId: true,
          startedAt: true,
          ipAddress: true,
          macAddress: true,
          bytesIn: true,
        },
        orderBy: { startedAt: "desc" },
      }),
      // The money, so a renewal can be recognised.
      tx.paymentIntent.findMany({
        where: { status: "success", subscriptionId: { not: null } },
        select: {
          subscriptionId: true,
          amountMinor: true,
          settledAt: true,
          createdAt: true,
        },
        orderBy: { settledAt: "desc" },
      }),
    ]);

    const rollup = new Map(
      sessions.map((s) => [s.subscriberId as string, s]),
    );
    const liveBySubscriber = new Map<string, (typeof live)[number]>();
    for (const session of live) {
      if (!session.subscriberId) continue;
      if (!liveBySubscriber.has(session.subscriberId)) {
        liveBySubscriber.set(session.subscriberId, session);
      }
    }
    const lastPayment = new Map<string, (typeof payments)[number]>();
    for (const payment of payments) {
      if (!payment.subscriptionId) continue;
      if (!lastPayment.has(payment.subscriptionId)) {
        lastPayment.set(payment.subscriptionId, payment);
      }
    }

    return subs.map((s) => {
      const summary = rollup.get(s.id);
      const liveSession = liveBySubscriber.get(s.id) ?? null;
      const payment = lastPayment.get(s.id);
      const settledAt = payment?.settledAt ?? null;

      return {
        id: s.id,
        accountNumber: s.customer.accountNumber,
        name: s.customer.fullName,
        status: s.status,
        isTrial: s.isTrial,
        createdAt: s.createdAt,
        currentPeriodStart: s.currentPeriodStart,
        currentPeriodEnd: s.currentPeriodEnd,
        endedAt: s.endedAt,
        lastSessionAt: summary?._max.startedAt ?? null,
        liveSession: liveSession
          ? {
              startedAt: liveSession.startedAt,
              ipAddress: liveSession.ipAddress,
              macAddress: liveSession.macAddress,
              bytesIn: liveSession.bytesIn,
            }
          : null,
        bytesIn: summary?._sum.bytesIn ?? 0n,
        bytesOut: summary?._sum.bytesOut ?? 0n,
        sessionCount: summary?._count._all ?? 0,
        lastPaymentAt: settledAt,
        // A renewal paid before the period it covers is an advance
        // renewal: the customer paid ahead, and the period has not
        // started yet.
        paidInAdvance:
          settledAt !== null && settledAt < s.currentPeriodStart,
        priceMinor: s.plan.priceMinor,
      };
    });
  });
}

/**
 * The sales, for the five windows the panel quotes them over.
 *
 * Two kinds: package sales (a subscription paid for) and hotspot sales (a
 * voucher bought). They are money in different ways — one is a recurring
 * relationship and the other is a walk-in — so they are never added
 * together.
 */
export async function subscriberSales(session: StaffSession) {
  return withTenant(session.tenantId, async (tx) => {
    const [payments, vouchers] = await Promise.all([
      tx.paymentIntent.findMany({
        where: { status: "success" },
        select: { amountMinor: true, settledAt: true, createdAt: true },
      }),
      tx.voucher.findMany({
        where: { status: "active" },
        select: { priceMinor: true, usedAt: true, createdAt: true },
      }),
    ]);

    return {
      packages: payments.map((p) => ({
        at: p.settledAt ?? p.createdAt,
        amountMinor: p.amountMinor,
      })),
      hotspot: vouchers.map((v) => ({
        at: v.usedAt ?? v.createdAt,
        amountMinor: v.priceMinor,
      })),
    };
  });
}

export async function getSubscriber(session: StaffSession, id: string) {
  return withTenant(session.tenantId, (tx) =>
    tx.subscription.findFirst({
      where: { id },
      include: {
        customer: true,
        plan: true,
        radiusProvision: {
          select: {
            resolvedAuthAuthority: true,
            accountingSource: true,
            state: true,
            appliedAt: true,
            lastError: true,
          },
        },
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
        siteId: true,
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
        connectorBinding: {
          select: {
            connector: {
              select: { name: true, version: true, status: true, lastSeenAt: true },
            },
          },
        },
      },
    }),
  );

  return devices.map((d) => ({
    id: d.id,
    siteId: d.siteId,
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
    connector: d.connectorBinding
      ? {
          name: d.connectorBinding.connector.name,
          version: d.connectorBinding.connector.version,
          status: d.connectorBinding.connector.status,
          lastSeenAt: d.connectorBinding.connector.lastSeenAt,
          canWriteAccounts: supportsAccessAccountReconcile(
            d.connectorBinding.connector.version,
          ),
        }
      : null,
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

export async function listVouchers(
  session: StaffSession,
  requestedPage = 1,
  pageSize = 100,
) {
  return withTenant(session.tenantId, async (tx) => {
    const where = { tenantId: session.tenantId };
    const total = await tx.voucher.count({ where });
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(Math.max(1, Math.floor(requestedPage)), pageCount);
    const vouchers = await tx.voucher.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: { plan: true },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    const now = new Date();
    return {
      items: vouchers.map((voucher) => ({
        ...voucher,
        status: effectiveVoucherStatus(voucher.status, voucher.expiresAt, now),
      })),
      total,
      page,
      pageSize,
      pageCount,
    };
  });
}

/**
 * Recent voucher series, with lifecycle counts calculated over every code
 * in each batch rather than only the visible voucher register page.
 */
export async function listVoucherBatches(
  session: StaffSession,
  requestedPage = 1,
  pageSize = 50,
) {
  return withTenant(session.tenantId, async (tx) => {
    const where = { tenantId: session.tenantId };
    const total = await tx.voucherBatch.count({ where });
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(Math.max(1, Math.floor(requestedPage)), pageCount);
    const batches = await tx.voucherBatch.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        plan: { select: { name: true } },
        nasDevice: {
          select: {
            name: true,
            site: { select: { name: true } },
          },
        },
        _count: { select: { vouchers: true } },
      },
    });
    const batchIds = batches.map((batch) => batch.id);
    if (batchIds.length === 0) {
      return { items: [], total, page, pageSize, pageCount };
    }

    const now = new Date();
    const baseWhere = {
      tenantId: session.tenantId,
      batchId: { in: batchIds },
    };
    const [available, redeemed, expired, disabled] = await Promise.all([
      tx.voucher.groupBy({
        by: ["batchId"],
        where: { ...baseWhere, status: "unused", expiresAt: { gt: now } },
        _count: { _all: true },
      }),
      tx.voucher.groupBy({
        by: ["batchId"],
        where: { ...baseWhere, status: "active" },
        _count: { _all: true },
      }),
      tx.voucher.groupBy({
        by: ["batchId"],
        where: {
          ...baseWhere,
          OR: [
            { status: "expired" },
            { status: "unused", expiresAt: { lte: now } },
          ],
        },
        _count: { _all: true },
      }),
      tx.voucher.groupBy({
        by: ["batchId"],
        where: { ...baseWhere, status: "disabled" },
        _count: { _all: true },
      }),
    ]);

    const counts = (rows: typeof available) =>
      new Map(rows.map((row) => [row.batchId ?? "", row._count._all]));

    const availableByBatch = counts(available);
    const redeemedByBatch = counts(redeemed);
    const expiredByBatch = counts(expired);
    const disabledByBatch = counts(disabled);

    return {
      items: batches.map((batch) => ({
        ...batch,
        availableCount: availableByBatch.get(batch.id) ?? 0,
        redeemedCount: redeemedByBatch.get(batch.id) ?? 0,
        expiredCount: expiredByBatch.get(batch.id) ?? 0,
        disabledCount: disabledByBatch.get(batch.id) ?? 0,
      })),
      total,
      page,
      pageSize,
      pageCount,
    };
  });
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

/**
 * Everything the dashboard's panels need, in one tenant-scoped read.
 *
 * WHY ONE FUNCTION AND NOT SEVEN
 *
 * The dashboard asks for the same rows from half a dozen panels — the
 * subscriptions, the invoices, the payments, the metered traffic and the
 * prepaid vouchers — and each panel wants them as plain snapshots, not as
 * Prisma rows. Fetching them here and reducing them to snapshots keeps the
 * analytics pure (they take plain data) and keeps the page free of Prisma.
 *
 * It is also one transaction, so the panels cannot disagree with each
 * other: the cash position and the subscriber count are read from the same
 * moment in time.
 */
export async function getDashboardAnalytics(session: StaffSession) {
  return withTenant(session.tenantId, async (tx) => {
    const [subscriptions, invoices, payments, usageRollups, vouchers] =
      await Promise.all([
        tx.subscription.findMany({
          include: { plan: true },
        }),
        tx.invoice.findMany({
          where: { status: { not: "void" } },
        }),
        tx.paymentIntent.findMany({
          where: { status: { in: ["success", "reversed"] } },
        }),
        tx.usageRollup.findMany({
          include: { subscription: { include: { plan: true } } },
        }),
        tx.voucher.findMany(),
      ]);

    return {
      subscriptions: subscriptions.map((s) =>
        toSubscriptionSnapshot({
          id: s.id,
          status: s.status,
          priceMinor: s.plan.priceMinor,
          cycleAnchor: s.cycleAnchor,
          endedAt: s.endedAt,
          isTrial: s.isTrial,
          planName: s.plan.name,
          accessType: s.accessType,
          connectionType: s.connectionType,
        }),
      ),
      invoices: invoices.map((i) => ({
        amountMinor: i.totalMinor,
        // How much of it has been paid. Without it a part-paid invoice
        // reads as wholly owed, and the arrears total disagrees with the
        // ageing buckets.
        amountPaidMinor: i.amountPaidMinor,
        dueAt: i.dueAt,
        paid: i.status === "paid",
        // The day the invoice was raised, so "what was billed this month"
        // can be asked of it. Without it an invoice only has a month when
        // it falls due.
        issuedAt: i.issuedAt,
      })),
      payments: payments.map((p) => ({
        amountMinor: p.amountMinor,
        paidAt: p.settledAt ?? p.createdAt,
        reversed: p.status === "reversed",
      })),
      // The metered traffic, with the cap it is measured against. The cap
      // belongs to the plan, so it comes across with the row — a usage
      // figure without its cap is a number nobody can act on.
      usage: usageRollups.map((u) => ({
        subscriptionId: u.subscriptionId,
        planName: u.subscription.plan.name,
        usedBytes: u.inputOctets + u.outputOctets,
        capBytes: u.subscription.plan.dataCapBytes,
      })),
      vouchers: vouchers.map((v) => ({
        status: v.status,
        priceMinor: v.priceMinor,
        accessType: v.accessType,
        createdAt: v.createdAt,
        redeemedAt: v.usedAt,
      })),
    };
  });
}
