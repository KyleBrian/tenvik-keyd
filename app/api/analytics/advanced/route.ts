/**
 * The board's analytics.
 *
 * Churn, forecast, cohorts, lifetime value, dunning effectiveness and
 * time to collect — the numbers that get asked about in a board meeting
 * and that the platform could not produce before.
 *
 * THE EXPORT
 *
 * Every number on every screen was trapped in the console. An operator's
 * accountant wants a CSV, and it is the single most-requested thing in
 * this category.
 *
 * So the same endpoint serves both: JSON for the screen, CSV for the
 * spreadsheet. `?format=csv&report=churn` returns a file.
 *
 * WHY CSV AND NOT XLSX
 *
 * Because a spreadsheet format is a much bigger surface for a formula
 * injection. A cell beginning with `=`, `+`, `-` or `@` is interpreted by
 * Excel and LibreOffice as a formula, and a subscriber's name or a
 * customer-supplied note becomes executable code on the accountant's
 * machine when they open the file.
 *
 * The sanitiser below prefixes any cell that starts with one of those
 * characters with an apostrophe, which Excel reads as "this is text". It
 * is the difference between an export and an attack.
 */

import { json } from "@/lib/http";
import { apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  csvCell,
  churnSeries,
  cohortTable,
  dunningEffectiveness,
  forecastMrr,
  lifetimeValue,
  timeToCollect,
  usageDistribution,
  type CohortSubscription,
  type DunningRecord,
} from "@/lib/analytics/advanced";

export const dynamic = "force-dynamic";

/**
 * The subscriptions, in the shape the analytics need.
 */
async function subscriptionsFor(
  tenantId: string,
): Promise<CohortSubscription[]> {
  return withTenant(tenantId, (tx) =>
    tx.subscription.findMany({
      where: { tenantId },
      select: {
        id: true,
        status: true,
        // The subscription carries no price of its own — the price comes
        // from the plan, and a plan's price can change. For the analytics
        // the CURRENT price is the right one: churn is measured against
        // what the subscriber is worth now.
        createdAt: true,
        endedAt: true,
        isTrial: true,
        plan: { select: { name: true, priceMinor: true } },
      },
    }),
  ).then((rows) =>
    rows.map((row) => ({
      id: row.id,
      status: row.status,
      priceMinor: row.plan.priceMinor,
      startedAt: row.createdAt,
      endedAt: row.endedAt,
      isTrial: row.isTrial,
      planName: row.plan.name,
      cohort: `${row.createdAt.getUTCFullYear()}-${String(
        row.createdAt.getUTCMonth() + 1,
      ).padStart(2, "0")}`,
    })),
  );
}

/**
 * The dunning records, for the effectiveness figures.
 *
 * A dunning action is "recovered" when the invoice it was about was paid
 * afterwards. That is the join that makes the effectiveness number
 * meaningful rather than a count of messages sent.
 */
async function dunningFor(tenantId: string): Promise<DunningRecord[]> {
  return withTenant(tenantId, async (tx) => {
    const actions = await tx.dunningAction.findMany({
      where: { tenantId },
      select: {
        invoiceId: true,
        action: true,
        sentAt: true,
        amountMinor: true,
      },
      orderBy: { sentAt: "desc" },
      take: 1000,
    });

    const invoiceIds = actions
      .map((action) => action.invoiceId)
      .filter((id): id is string => id !== null);

    const invoices = await tx.invoice.findMany({
      where: { tenantId, id: { in: invoiceIds } },
      select: { id: true, status: true, paidAt: true },
    });

    const paid = new Set(
      invoices
        .filter((invoice) => invoice.status === "paid")
        .map((invoice) => invoice.id),
    );

    return actions.map((action) => ({
      invoiceId: action.invoiceId,
      action: action.action,
      sentAt: action.sentAt,
      amountMinor: action.amountMinor,
      recovered: action.invoiceId !== null && paid.has(action.invoiceId),
    }));
  });
}

/**
 * The reports this endpoint can produce.
 */
const REPORTS = [
  "churn",
  "forecast",
  "cohorts",
  "lifetime",
  "dunning",
  "collection",
  "usage",
] as const;

export async function GET(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const url = new URL(request.url);
  const format = url.searchParams.get("format") ?? "json";
  const report = url.searchParams.get("report") ?? "all";
  const months = Math.min(
    36,
    Math.max(1, Number(url.searchParams.get("months") ?? 12)),
  );

  const subs = await subscriptionsFor(session.tenantId);

  // The CSV export. One report at a time, because a CSV with several
  // unrelated tables in it is not a spreadsheet anybody can use.
  if (format === "csv") {
    if (!REPORTS.includes(report as (typeof REPORTS)[number])) {
      return json(
        {
          error: "unknown_report",
          message: `"${report}" is not a report that can be exported`,
          reports: REPORTS,
        },
        { status: 400 },
      );
    }

    const csv = await buildCsv(
      report as (typeof REPORTS)[number],
      session.tenantId,
      subs,
      months,
    );

    if (!csv) {
      return json(
        { error: "unknown_report", message: "That report cannot be exported" },
        { status: 400 },
      );
    }

    return new Response(csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="tenvik-${report}.csv"`,
        "cache-control": "no-store",
      },
    });
  }

  const dunning = await dunningFor(session.tenantId);

  const invoices = await withTenant(session.tenantId, (tx) =>
    tx.invoice.findMany({
      where: { tenantId: session.tenantId, status: "paid" },
      select: { issuedAt: true, paidAt: true, totalMinor: true },
      orderBy: { issuedAt: "desc" },
      take: 2000,
    }),
  );

  const usage = await withTenant(session.tenantId, async (tx) => {
    const rows = await tx.subscription.findMany({
      where: { tenantId: session.tenantId, isTrial: false },
      select: {
        id: true,
        plan: { select: { name: true, dataCapBytes: true } },
      },
    });

    // The usage figures come from the rollups, which are the summarised
    // accounting data rather than the raw session logs.
    const rollups = await tx.usageRollup.findMany({
      where: { tenantId: session.tenantId },
      select: {
        subscriptionId: true,
        inputOctets: true,
        outputOctets: true,
      },
    });

    const totals = new Map<string, bigint>();
    for (const rollup of rollups) {
      const current = totals.get(rollup.subscriptionId) ?? 0n;
      totals.set(
        rollup.subscriptionId,
        current + rollup.inputOctets + rollup.outputOctets,
      );
    }

    return rows.map((row) => ({
      planName: row.plan.name,
      capBytes: row.plan.dataCapBytes,
      usedBytes: totals.get(row.id) ?? 0n,
    }));
  });

  return json({
    churn: churnSeries(subs, months),
    forecast: forecastMrr(subs, months),
    cohorts: cohortTable(subs),
    lifetime: lifetimeValue(subs),
    dunning: dunningEffectiveness(dunning),
    collection: timeToCollect(invoices),
    usage: usageDistribution(usage),
    generatedAt: new Date().toISOString(),
  });
}

/**
 * Build the CSV for one report.
 */
async function buildCsv(
  report: (typeof REPORTS)[number],
  tenantId: string,
  subs: CohortSubscription[],
  months: number,
): Promise<string | null> {
  const header = (headers: string[]) => headers.map(csvCell).join(",");

  const rows = (values: Array<Array<unknown>>) =>
    values.map((row) => row.map(csvCell).join(",")).join("\n");

  if (report === "churn") {
    const series = churnSeries(subs, months);
    return [
      header(["month", "churned", "at_risk", "logo_churn_percent", "mrr_lost_minor", "mrr_at_risk_minor", "added"]),
      rows(
        series.map((point) => [
          point.month,
          point.churned,
          point.atRisk,
          point.logoChurnPercent.toFixed(2),
          point.mrrLostMinor.toString(),
          point.mrrAtRiskMinor.toString(),
          point.added,
        ]),
      ),
    ].join("\n");
  }

  if (report === "forecast") {
    const points = forecastMrr(subs, months);
    return [
      header(["month", "committed_minor", "at_risk_minor", "projected_minor"]),
      rows(
        points.map((point) => [
          point.month,
          point.committedMinor.toString(),
          point.atRiskMinor.toString(),
          point.projectedMinor.toString(),
        ]),
      ),
    ].join("\n");
  }

  if (report === "cohorts") {
    const table = cohortTable(subs);
    return [
      header(["cohort", "size", "retained", "retention_percent", "arpu_minor", "average_lifetime_months"]),
      rows(
        table.map((row) => [
          row.cohort,
          row.size,
          row.retained,
          row.retentionPercent.toFixed(2),
          row.arpuMinor.toString(),
          row.averageLifetimeMonths.toFixed(1),
        ]),
      ),
    ].join("\n");
  }

  if (report === "lifetime") {
    const ltv = lifetimeValue(subs);
    return [
      header(["metric", "value"]),
      rows([
        ["ltv_minor", ltv.ltvMinor.toString()],
        ["average_lifetime_months", ltv.averageLifetimeMonths.toFixed(1)],
        [
          "payback_months",
          ltv.paybackMonths === null ? "not tracked" : ltv.paybackMonths.toFixed(2),
        ],
        ["acquisition_tracked", ltv.acquisitionTracked ? "yes" : "no"],
      ]),
    ].join("\n");
  }

  if (report === "dunning") {
    const effectiveness = dunningEffectiveness(await dunningFor(tenantId));
    return [
      header(["metric", "value"]),
      rows([
        ["actions", effectiveness.actions],
        ["recovered_minor", effectiveness.recoveredMinor.toString()],
        ["written_off_minor", effectiveness.writtenOffMinor.toString()],
        ["recovery_rate_percent", effectiveness.recoveryRatePercent.toFixed(2)],
      ]),
    ].join("\n");
  }

  if (report === "collection") {
    const invoices = await withTenant(tenantId, (tx) =>
      tx.invoice.findMany({
        where: { tenantId, status: "paid" },
        select: { issuedAt: true, paidAt: true, totalMinor: true },
        take: 2000,
      }),
    );
    const collection = timeToCollect(invoices);
    return [
      header(["metric", "value"]),
      rows([
        ["median_days", collection.medianDays],
        ["average_days", collection.averageDays.toFixed(1)],
        ["p90_days", collection.p90Days],
        ["invoices_measured", collection.count],
      ]),
    ].join("\n");
  }

  if (report === "usage") {
    const rowsIn = await withTenant(tenantId, async (tx) => {
      const list = await tx.subscription.findMany({
        where: { tenantId, isTrial: false },
        select: {
          id: true,
          plan: { select: { name: true, dataCapBytes: true } },
        },
      });
      const rollups = await tx.usageRollup.findMany({
        where: { tenantId },
        select: { subscriptionId: true, inputOctets: true, outputOctets: true },
      });
      const totals = new Map<string, bigint>();
      for (const rollup of rollups) {
        totals.set(
          rollup.subscriptionId,
          (totals.get(rollup.subscriptionId) ?? 0n) +
            rollup.inputOctets +
            rollup.outputOctets,
        );
      }
      return list.map((row) => ({
        planName: row.plan.name,
        capBytes: row.plan.dataCapBytes,
        usedBytes: totals.get(row.id) ?? 0n,
      }));
    });

    const distribution = usageDistribution(rowsIn);
    return [
      header(["plan", "subscribers", "average_used_percent", "peak_used_percent", "at_cap"]),
      rows(
        distribution.map((row) => [
          row.plan,
          row.subscribers,
          row.averageUsedPercent.toFixed(2),
          row.peakUsedPercent.toFixed(2),
          row.atCap,
        ]),
      ),
    ].join("\n");
  }

  return null;
}
