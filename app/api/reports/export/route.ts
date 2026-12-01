/**
 * The report exports.
 *
 * WHY A CSV AND NOT A PDF
 *
 * Because the person who wants this is the person with a spreadsheet. A CSV
 * of a cohort table goes straight into the finance deck; a PDF of the same
 * table has to be typed into it by hand.
 *
 * WHY THE CELLS ARE QUOTED
 *
 * The values in these reports are partly operator-supplied — plan names,
 * subscriber names, a dunning note — and a spreadsheet treats a cell
 * beginning with `=`, `+`, `-` or `@` as a FORMULA. A plan called
 * "=HYPERLINK(...)" would then be executed on the machine of whoever opens
 * the file. The escaping is done by the platform's own csvCell(), which is
 * the same one the rest of the billing exports use.
 *
 * WHY EACH REPORT IS ITS OWN REQUEST
 *
 * A single "export everything" file would be a spreadsheet with six
 * different tables in it and no way to ask for one of them. The reports are
 * separate questions and they are exported separately, which also means a
 * file never contains a section the operator did not ask for.
 */

import { apiPermission } from "@/lib/auth";
import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { toCsv } from "@/lib/analytics/advanced";
import { getAdvancedReports, type AdvancedReports } from "@/lib/reports-advanced";

export const dynamic = "force-dynamic";

/** The reports that can be exported. */
const REPORTS = [
  "cohorts",
  "churn",
  "plans",
  "plan-retention",
  "network",
  "dunning",
  "usage",
] as const;

type ReportName = (typeof REPORTS)[number];

export async function GET(request: Request) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const auth = await apiPermission("viewBilling");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });

  const requested = new URL(request.url).searchParams.get("report") ?? "";
  if (!(REPORTS as readonly string[]).includes(requested)) {
    return json(
      { error: `Pass ?report=<one of: ${REPORTS.join(", ")}>.` },
      { status: 400 },
    );
  }

  const reports = await getAdvancedReports(auth.session);
  const { headers, rows } = build(requested as ReportName, reports);

  const csv = toCsv(headers, rows);

  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="tenvik-${requested}.csv"`,
      "cache-control": "no-store",
    },
  });
}

/**
 * The headers and the rows of one report.
 *
 * The money goes out as minor units, not as a formatted string. A cell
 * with "KES 1,500.00" in it is a cell a spreadsheet cannot sum, and a
 * report that cannot be summed is a picture of a report. The unit is in
 * the header, where it belongs.
 */
function build(
  report: ReportName,
  reports: AdvancedReports,
): { headers: string[]; rows: Array<Record<string, unknown>> } {
  switch (report) {
    case "cohorts":
      return {
        headers: [
          "cohort",
          "size",
          "retained",
          "retention_percent",
          "arpu_minor",
          "average_lifetime_months",
        ],
        rows: reports.cohorts.map((row) => ({
          cohort: row.cohort,
          size: row.size,
          retained: row.retained,
          retention_percent: round(row.retentionPercent),
          arpu_minor: row.arpuMinor,
          average_lifetime_months: round(row.averageLifetimeMonths),
        })),
      };

    case "churn":
      return {
        headers: [
          "month",
          "at_risk",
          "churned",
          "added",
          "logo_churn_percent",
          "revenue_churn_percent",
          "mrr_lost_minor",
          "mrr_at_risk_minor",
        ],
        rows: reports.churn.map((row) => ({
          month: row.month,
          at_risk: row.atRisk,
          churned: row.churned,
          added: row.added,
          logo_churn_percent: round(row.logoChurnPercent),
          revenue_churn_percent: round(row.revenueChurnPercent),
          mrr_lost_minor: row.mrrLostMinor,
          mrr_at_risk_minor: row.mrrAtRiskMinor,
        })),
      };

    case "plans":
      return {
        headers: [
          "plan",
          "subscribers",
          "mrr_minor",
          "collected_minor",
          "arpa_minor",
          "arrears_minor",
        ],
        rows: reports.planEconomics.map((row) => ({
          plan: row.planName,
          subscribers: row.subscriberCount,
          mrr_minor: row.mrrMinor,
          collected_minor: row.collectedMinor,
          arpa_minor: row.arpaMinor,
          arrears_minor: row.arrearsMinor,
        })),
      };

    case "plan-retention":
      return {
        headers: [
          "plan",
          "subscribers",
          "retained",
          "retention_percent",
          "arpu_minor",
        ],
        rows: reports.planRetention.map((row) => ({
          plan: row.plan,
          subscribers: row.subscribers,
          retained: row.retained,
          retention_percent: round(row.retentionPercent),
          arpu_minor: row.arpuMinor,
        })),
      };

    case "network":
      return {
        headers: ["dimension", "name", "subscribers", "sessions", "bytes"],
        rows: [
          ...reports.network.bySite.map((row) => ({
            dimension: "site",
            name: row.site,
            subscribers: row.subscribers,
            sessions: row.sessions,
            bytes: row.bytes,
          })),
          ...reports.network.byAccessType.map((row) => ({
            dimension: "access_type",
            name: row.accessType,
            subscribers: row.subscribers,
            sessions: row.sessions,
            bytes: row.bytes,
          })),
        ],
      };

    case "dunning":
      return {
        headers: [
          "action",
          "channel",
          "outcome",
          "customer",
          "amount_minor",
          "sent_at",
          "recovered",
        ],
        rows: reports.dunning.records.map((row) => ({
          action: row.action,
          channel: row.channel,
          outcome: row.outcome,
          customer: row.customerName ?? "",
          amount_minor: row.amountMinor,
          sent_at: row.sentAt,
          recovered: row.recovered ? "yes" : "no",
        })),
      };

    case "usage":
      return {
        headers: [
          "plan",
          "subscribers",
          "average_used_percent",
          "peak_used_percent",
          "at_cap",
        ],
        rows: reports.usage.map((row) => ({
          plan: row.plan,
          subscribers: row.subscribers,
          average_used_percent: round(row.averageUsedPercent),
          peak_used_percent: round(row.peakUsedPercent),
          at_cap: row.atCap,
        })),
      };

    default:
      return { headers: ["report"], rows: [{ report }] };
  }
}

/** Two decimal places, without the trailing noise. */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}
