import { requireStaff } from "@/lib/auth";
import {
  filterFairUseRows,
  loadFairUseBoard,
  loadThrottleLog,
  parseFairUseFilters,
  type FairUseRow,
} from "@/lib/usage/fair-use";
import { loadTraffic, type TrafficDay } from "@/lib/usage/traffic";
import { formatBytes, formatMoneyShort, plural } from "@/lib/analytics";
import { ACCESS_LABELS, CHART_COLOURS } from "@/lib/analytics/network";
import { PanelProblem } from "@/components/panel-status";
import { loadTogether } from "@/lib/safe-load";
import {
  Badge,
  Card,
  DeltaPill,
  EmptyState,
  Input,
  PageHeader,
  Select,
  StatStrip,
  Table,
} from "@/components/ui";
import { LineChart } from "@/components/charts";
import { CapMeter, FupStateBadge } from "@/components/usage-fup-meter";

export const dynamic = "force-dynamic";

/**
 * Usage and fair use.
 *
 * THE ORDER OF THE PAGE IS THE ORDER OF THE QUESTIONS
 *
 * An operator opening this screen is asking, in this order: who is close
 * to their cap, who has been throttled and why, how much is being consumed
 * and by whom, what did the throttle actually do, and which kind of access
 * is growing. So the page answers in that order.
 *
 * TWO SOURCES, AND THE PAGE SAYS WHICH IS WHICH
 *
 * The fair-use board is built from the usage rollups, which are bucketed by
 * billing period — one row per subscriber per period, because a cap is
 * measured against the period the subscriber is billed for. The daily
 * traffic is built from the session log, because a period is not a day and
 * the rollups cannot answer "how much did we move on Tuesday".
 *
 * A NUMBER THAT IS NOT THERE IS SAID TO BE NOT THERE
 *
 * A subscriber whose period has not been metered is not a subscriber who has
 * used nothing, and a session log that has never been written to is not a
 * network that carried nothing. Where a figure is missing the page says so
 * rather than printing a zero, because a zero on a usage screen is a
 * statement about the subscriber, and a statement nobody made is worse than
 * a blank.
 */
export default async function UsagePage({
  searchParams,
}: {
  searchParams: Promise<{
    state?: string;
    plan?: string;
    q?: string;
  }>;
}) {
  const session = await requireStaff("/dashboard/usage");
  const params = await searchParams;
  const filters = parseFairUseFilters(params);

  const loaded = await loadTogether([
    loadFairUseBoard(session.tenantId),
    loadTraffic(session.tenantId, 30),
    loadTraffic(session.tenantId, 30, 30),
    loadThrottleLog(session.tenantId),
  ] as const);

  const header = (
    <PageHeader
      title="Usage & FUP"
          />
  );

  if (!loaded.ok) {
    return (
      <>
        {header}
        <PanelProblem label="Usage and fair use" />
      </>
    );
  }

  const [board, traffic, previous, throttleLog] = loaded.value;

  const shown = filterFairUseRows(board.rows, filters);
  const summary = board.summary;

  const overCap = summary.over + summary.throttled;

  // The traffic, in the figures the operator reads.
  const trafficBytes = traffic.days.reduce(
    (sum, day) => sum + day.bytesIn + day.bytesOut,
    0n,
  );
  const busiestDay = traffic.days.reduce<TrafficDay | null>((busiest, day) => {
    const bytes = day.bytesIn + day.bytesOut;
    if (!busiest) return day;
    const busiestBytes = busiest.bytesIn + busiest.bytesOut;
    return bytes > busiestBytes ? day : busiest;
  }, null);

  // The access types, in the order an operator reads them: PPPoE first,
  // because it is the product, and hotspot after it.
  const accessTypes = ["pppoe", "hotspot", "vlan", "unknown"];
  const accessRows = accessTypes
    .map((accessType) => {
      const current =
        traffic.byAccessType.find((row) => row.accessType === accessType) ??
        null;
      const before =
        previous.byAccessType.find((row) => row.accessType === accessType) ??
        null;
      return { accessType, current, before };
    })
    .filter((row) => row.current !== null || row.before !== null);

  const accessSessions = accessRows.reduce(
    (sum, row) => sum + (row.current?.sessions ?? 0),
    0,
  );
  const accessBytes = accessRows.reduce(
    (sum, row) => sum + (row.current?.bytesIn ?? 0n) + (row.current?.bytesOut ?? 0n),
    0n,
  );
  const accessSeconds = accessRows.reduce(
    (sum, row) => sum + (row.current?.seconds ?? 0n),
    0n,
  );
  const accessBytesIn = accessRows.reduce(
    (sum, row) => sum + (row.current?.bytesIn ?? 0n),
    0n,
  );
  const accessBytesOut = accessRows.reduce(
    (sum, row) => sum + (row.current?.bytesOut ?? 0n),
    0n,
  );

  const busiestAccess = accessRows.reduce<(typeof accessRows)[number] | null>(
    (busiest, row) => {
      const bytes =
        (row.current?.bytesIn ?? 0n) + (row.current?.bytesOut ?? 0n);
      if (!busiest) return row;
      const busiestBytes =
        (busiest.current?.bytesIn ?? 0n) + (busiest.current?.bytesOut ?? 0n);
      return bytes > busiestBytes ? row : busiest;
    },
    null,
  );

  return (
    <>
      {header}

      <StatStrip
        className="mb-4"
        stats={[
          {
            label: "Subscribers",
            value: summary.subscribers,
            hint: `${summary.capped} with a cap, ${summary.unlimited} on uncapped plans`,
          },
          {
            label: "Used this period",
            value: summary.measured > 0 ? formatBytes(summary.usedBytes) : "—",
            hint:
              summary.measured > 0
                ? `${summary.measured} metered${
                    summary.unmeasured > 0
                      ? `, ${summary.unmeasured} not yet measured`
                      : ""
                  }`
                : "No usage rollups for the current period yet",
          },
          {
            label: "Over their cap",
            value: overCap,
            tone: overCap > 0 ? "bad" : "neutral",
            hint: `${summary.throttled} throttled, ${summary.over} not throttled`,
          },
          {
            label: "Throttled",
            value: summary.throttled,
            tone: summary.throttled > 0 ? "warn" : "neutral",
            hint:
              summary.throttled > 0
                ? "Over their cap, and running at the throttled rate"
                : "Nobody is running at a throttled rate",
          },
        ]}
      />

      <Card
        className="mb-4"
        title="Who is close to their cap"
        description="Each subscriber's usage in the period they are currently billed for, against their plan's cap. Active and grace subscriptions."
      >
        <form method="get" action="/dashboard/usage" className="mb-4 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Select
              label="State"
              name="state"
              defaultValue={filters.state}
              options={[
                { value: "all", label: "Every subscriber" },
                { value: "within", label: "Within cap" },
                { value: "over", label: "Over cap, not throttled" },
                { value: "throttled", label: "Throttled" },
                { value: "unmeasured", label: "Not measured yet" },
                { value: "unlimited", label: "Uncapped plans" },
              ]}
            />

            <Select
              label="Plan"
              name="plan"
              defaultValue={filters.planId ?? ""}
              options={[
                { value: "", label: "Every plan" },
                ...board.plans.map((plan) => ({
                  value: plan.planId,
                  label: plan.planName,
                })),
              ]}
            />

            <div className="sm:col-span-2">
              <Input
                label="Search"
                name="q"
                defaultValue={filters.search}
                placeholder="name, username or account number"
                hint="The name on the bill, the username they type, or the account number"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="rounded-panel bg-emerald-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500"
            >
              Apply the filters
            </button>
            <a
              href="/dashboard/usage"
              className="rounded-panel border border-zinc-800 px-3 py-2 text-sm text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-100"
            >
              Clear
            </a>
            <span className="text-[12px] text-zinc-500">
              {shown.length === board.rows.length
                ? "Every subscription on the board"
                : `${shown.length} of ${board.rows.length} subscriptions`}
            </span>
          </div>
        </form>

        {shown.length === 0 ? (
          board.rows.length === 0 ? (
            <EmptyState message="There are no active or grace subscriptions on this platform, so there is nobody to measure against a cap." />
          ) : (
            <EmptyState message="No subscription matches those filters. Clear them and try again." />
          )
        ) : (
          <Table
            headers={[
              "Subscriber",
              "Plan",
              "Used",
              "Cap",
              "Left",
              "Of cap",
              "Decision",
            ]}
            columns={[
              {},
              { hideBelow: "md" },
              { align: "right" },
              { align: "right", hideBelow: "sm" },
              { align: "right" },
              { hideBelow: "lg" },
              { hideBelow: "md" },
            ]}
          >
            {shown.map((row) => (
              <tr key={row.subscriptionId}>
                <td className="px-3 py-2">
                  <span className="text-zinc-200">{row.customerName}</span>
                  <div className="font-mono text-[10px] text-zinc-500">
                    {row.username} · {row.accountNumber}
                  </div>
                  <div className="text-[10px] text-zinc-600">
                    {row.accountingSource === "radius"
                      ? "FreeRADIUS accounting"
                      : row.accountingSource === "routeros"
                        ? "RouterOS local accounting"
                        : "Accounting source unresolved"}
                  </div>
                </td>

                <td className="px-3 py-2 text-zinc-400">{row.planName}</td>

                <td className="px-3 py-2 font-mono text-[11px] text-zinc-300 tabular">
                  {row.usedBytes === null ? (
                    <span className="font-sans text-zinc-600">not measured</span>
                  ) : (
                    <>
                      {formatBytes(row.usedBytes)}
                      <span className="mt-0.5 block font-sans text-[10px] text-zinc-500">
                        {row.measurementQuality === "estimated"
                          ? "Estimated allocation"
                          : row.measurementQuality === "pending"
                            ? "Awaiting rollup"
                            : "Observed counters"}
                      </span>
                    </>
                  )}
                </td>

                <td className="px-3 py-2 font-mono text-[11px] text-zinc-400 tabular">
                  {row.capBytes > 0n ? (
                    formatBytes(row.capBytes)
                  ) : (
                    <span className="font-sans text-zinc-600">unlimited</span>
                  )}
                </td>

                <td className="px-3 py-2 font-mono text-[11px] tabular">
                  {row.remainingBytes === null ? (
                    <span className="font-sans text-zinc-600">—</span>
                  ) : row.remainingBytes < 0n ? (
                    <span className="text-rose-500">
                      over by {formatBytes(-row.remainingBytes)}
                    </span>
                  ) : (
                    <span className="text-zinc-400">
                      {formatBytes(row.remainingBytes)}
                    </span>
                  )}
                </td>

                <td className="px-3 py-2">
                  {row.percent === null ? (
                    <span className="text-zinc-600">—</span>
                  ) : (
                    <CapMeter percent={row.percent} />
                  )}
                </td>

                <td className="px-3 py-2">
                  <span title={row.reason}>
                    <FupStateBadge state={row.state} />
                  </span>
                  {row.enforcementPaused ? (
                    <div className="mt-0.5 text-[10px] text-amber-500">
                      Enforcement paused · {row.measurementIssue === "source_unresolved"
                        ? "accounting source unresolved"
                        : row.measurementIssue === "source_unavailable"
                          ? "accounting source unavailable"
                          : row.measurementIssue === "no_live_sample"
                        ? "no live counter sample"
                        : row.measurementIssue === "sample_stale"
                          ? "counter sample is stale"
                          : row.measurementIssue === "router_poll_unhealthy"
                            ? "router poll failed or is stale"
                            : "current-period counters pending"}
                    </div>
                  ) : row.measurementIssue === "source_unresolved" || row.measurementIssue === "source_unavailable" ? (
                    <div className="mt-0.5 text-[10px] text-amber-500">
                      Accounting source {row.measurementIssue === "source_unresolved" ? "unresolved" : "unavailable"}
                    </div>
                  ) : null}
                  <div className="mt-0.5 text-[11px] text-zinc-500">
                    {decisionDetail(row)}
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        )}

        <p className="mt-3 text-[12px] text-zinc-500">
          {board.rows.length === 0
            ? "There is nothing on the board to read."
            : summary.measured === 0
              ? "No subscriber on the board has a usage rollup for their current period, so nothing here has been measured yet. The rollups are written by the accounting ingest."
              : `${plural(summary.within, "subscriber is", "subscribers are")} inside their allowance, ${plural(summary.over, "is", "are")} over it without a throttle, and ${plural(summary.throttled, "has", "have")} been throttled.`}
          {summary.unmeasured > 0 && board.rows.length > 0
            ? ` ${plural(summary.unmeasured, "subscription has", "subscriptions have")} not been metered for the current period and ${summary.unmeasured === 1 ? "is" : "are"} not counted in either figure.`
            : ""}
        </p>
      </Card>

      <Card
        className="mb-4"
        title="How much is being consumed"
        description={`Daily traffic from cumulative RouterOS/FreeRADIUS counter deltas — the last ${traffic.windowDays} UTC days. Session starts are counted separately from traffic.`}
      >
        {!traffic.recorded ? (
          <EmptyState message="No sessions or counter observations have been recorded in this window. A flat line of zeroes would incorrectly imply that the network carried no traffic." />
        ) : !traffic.measured ? (
          <EmptyState message="Sessions have been recorded, but the selected accounting source has not produced a usable counter interval yet. Usage is not being reported as zero; check the router polling or RADIUS interim-accounting configuration." />
        ) : (
          <>
            <LineChart
              data={traffic.days.map((day) => ({
                label: day.label,
                sent: toMegabytes(day.bytesIn),
                received: toMegabytes(day.bytesOut),
              }))}
              series={[
                {
                  key: "sent",
                  color: CHART_COLOURS.viridian,
                  label: "Sent by the subscriber",
                },
                {
                  key: "received",
                  color: CHART_COLOURS.copper,
                  label: "Received by the subscriber",
                },
              ]}
              formatValue={(value) => `${value.toLocaleString("en-KE")} MB`}
              axisWidth={62}
              height={190}
            />
            {traffic.estimatedDays > 0 && (
              <p className="mt-3 text-xs text-amber-500">
                Estimated allocation on {traffic.estimatedDays} of {traffic.windowDays} days.
                Day-boundary splits, counter resets, gaps or incomplete observations can make
                those daily allocations approximate; the chart does not invent exact byte
                timestamps between samples.
              </p>
            )}
            {traffic.lastObservedAt && (
              <p className="mt-1 text-xs text-zinc-500">
                Counter observations through {traffic.lastObservedAt.toLocaleString("en-KE", {
                  timeZone: "Africa/Nairobi",
                  dateStyle: "medium",
                  timeStyle: "short",
                })} EAT.
              </p>
            )}
            <div className="mt-5 grid gap-4 border-t border-zinc-800 pt-4 sm:grid-cols-3">
              {[
                {
                  label: "Carried in the window",
                  value: formatBytes(trafficBytes),
                  hint: "Observed counter deltas, both directions",
                },
                {
                  label: "Busiest day",
                  value: busiestDay ? busiestDay.label : "—",
                  hint: busiestDay
                    ? formatBytes(busiestDay.bytesIn + busiestDay.bytesOut)
                    : "—",
                },
                {
                  label: "Sessions",
                  value: traffic.days.reduce((sum, day) => sum + day.sessions, 0),
                  hint: "Started in the window",
                },
              ].map((figure) => (
                <div key={figure.label}>
                  <div className="text-[13px] text-zinc-500">{figure.label}</div>
                  <div className="mt-1 text-[22px] font-medium leading-none tabular text-zinc-100">
                    {figure.value}
                  </div>
                  <div className="mt-1.5 text-[12px] text-zinc-500">
                    {figure.hint}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      <Card
        className="mb-4"
        title="Who is consuming it"
        description="Each plan, the subscribers on it, what they metered in their current period, and what they are worth in a month. Revenue counts the paying subscribers only — a trial is a free month, and it earns nothing."
      >
        {board.plans.length === 0 ? (
          <EmptyState message="There are no plans on this platform yet, so there is nothing to break the usage down by." />
        ) : (
          <Table
            headers={[
              "Plan",
              "Subscribers",
              "Trials",
              "Used",
              "Allowance",
              "Revenue / month",
            ]}
            columns={[
              {},
              { align: "right" },
              { align: "right", hideBelow: "sm" },
              { align: "right" },
              { align: "right", hideBelow: "md" },
              { align: "right" },
            ]}
          >
            {board.plans.map((plan) => (
              <tr key={plan.planId}>
                <td className="px-3 py-2 text-zinc-300">{plan.planName}</td>
                <td className="px-3 py-2 font-mono text-zinc-400 tabular">
                  {plan.subscribers}
                </td>
                <td className="px-3 py-2 font-mono text-zinc-500 tabular">
                  {plan.trials}
                </td>
                <td className="px-3 py-2 font-mono text-zinc-300 tabular">
                  {plan.measured === 0 ? (
                    <span className="font-sans text-zinc-600">
                      not measured yet
                    </span>
                  ) : (
                    <>
                      {formatBytes(plan.usedBytes)}
                      {plan.measured < plan.subscribers ? (
                        <div className="font-sans text-[10px] text-zinc-600">
                          {plan.subscribers - plan.measured} of{" "}
                          {plan.subscribers} not measured
                        </div>
                      ) : null}
                    </>
                  )}
                </td>
                <td className="px-3 py-2 font-mono text-zinc-500 tabular">
                  {plan.capBytes > 0n ? (
                    formatBytes(plan.capBytes)
                  ) : (
                    <span className="font-sans text-zinc-600">unlimited</span>
                  )}
                </td>
                <td className="px-3 py-2 font-mono text-zinc-200 tabular">
                  {formatMoneyShort(plan.revenueMinor)}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card
        className="mb-4"
        title="What the throttle did"
        description="The change of authorisation the platform sent to the router: the session it was sent to, the speed it cut the connection to, and when."
      >
        {throttleLog.records.length === 0 ? (
          <EmptyState message="No throttle has been sent. A throttle is written here when a subscriber goes over their cap while they are connected and the platform pushes the reduction to the live session." />
        ) : (
          <>
            <Table
              headers={[
                "Subscriber",
                "Session",
                "Cut to",
                "Applied",
                "CoA attributes",
              ]}
              columns={[
                {},
                { hideBelow: "md" },
                { align: "right" },
                { hideBelow: "sm" },
                { hideBelow: "lg" },
              ]}
            >
              {throttleLog.records.map((throttle) => (
                <tr key={`${throttle.subscriptionId}-${throttle.appliedAt.toISOString()}`}>
                  <td className="px-3 py-2">
                    <span className="text-zinc-200">{throttle.customerName}</span>
                    <div className="font-mono text-[10px] text-zinc-500">
                      {throttle.username} · {throttle.planName}
                    </div>
                  </td>

                  <td className="px-3 py-2">
                    {throttle.sessionKey ? (
                      <>
                        <span className="font-mono text-[11px] text-zinc-300">
                          {throttle.sessionKey}
                        </span>
                        <div className="mt-0.5 flex items-center gap-1.5">
                          {throttle.accessType && (
                            <Badge value={throttle.accessType} />
                          )}
                          {throttle.ipAddress && (
                            <span className="font-mono text-[10px] text-zinc-500">
                              {throttle.ipAddress}
                            </span>
                          )}
                        </div>
                      </>
                    ) : (
                      <span className="text-[11px] text-zinc-600">
                        not in the session log
                      </span>
                    )}
                  </td>

                  <td className="px-3 py-2 font-mono text-[11px] text-zinc-200 tabular">
                    {throttle.kbps === null ? (
                      <span className="font-sans text-zinc-600">not recorded</span>
                    ) : (
                      `${throttle.kbps} kbps`
                    )}
                  </td>

                  <td className="px-3 py-2 text-[11px] text-zinc-400">
                    {throttle.appliedAt.toLocaleString("en-GB", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </td>

                  <td className="px-3 py-2">
                    <div className="font-mono text-[10px] text-zinc-400">
                      {throttle.attributes
                        .map((attribute) => `${attribute.attribute} = ${attribute.value}`)
                        .join(", ")}
                    </div>
                  </td>
                </tr>
              ))}
            </Table>

            <p className="mt-3 text-[12px] text-zinc-500">
              The platform records the rate it applied and the time it applied
              it; it does not store the session id the packet carried. The
              session shown is the one the session log held for that subscriber
              at that moment. This is what was applied last, not a history of
              every change of authorisation — a later provisioning replaces
              it.
              {throttleLog.truncated
                ? ` Only the ${throttleLog.scanned} most recent applied attribute sets were checked, so there may be older throttles behind them.`
                : ""}
            </p>
          </>
        )}
      </Card>

      <Card
        title="Sessions by access type"
        description={`What each kind of access did in the last ${traffic.windowDays} days, and how it compares with the ${traffic.windowDays} days before it. "In" is what the subscriber sent; "out" is what the network sent back.`}
      >
        {!traffic.recorded ? (
          <EmptyState message="No sessions have been recorded in this window, so there is nothing to separate PPPoE from hotspot." />
        ) : (
          <>
            <Table
              headers={[
                "Access",
                "Sessions",
                "Session time",
                "In",
                "Out",
                "vs. previous",
              ]}
              columns={[
                {},
                { align: "right" },
                { align: "right", hideBelow: "sm" },
                { align: "right" },
                { align: "right" },
                { align: "right", hideBelow: "md" },
              ]}
            >
              {accessRows.map((row) => (
                <tr key={row.accessType}>
                  <td className="px-3 py-2">
                    <Badge value={row.accessType}>
                      {ACCESS_LABELS[row.accessType] ?? row.accessType}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-300 tabular">
                    {row.current?.sessions ?? 0}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400 tabular">
                    {formatDuration(row.current?.seconds ?? 0n)}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400 tabular">
                    {formatBytes(row.current?.bytesIn ?? 0n)}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400 tabular">
                    {formatBytes(row.current?.bytesOut ?? 0n)}
                  </td>
                  <td className="px-3 py-2">
                    {sessionDelta(row.current?.sessions ?? 0, row.before?.sessions ?? 0)}
                  </td>
                </tr>
              ))}

              <tr>
                <td className="px-3 py-2 font-medium text-zinc-300">All access types</td>
                <td className="px-3 py-2 font-mono font-medium text-zinc-200 tabular">
                  {accessSessions}
                </td>
                <td className="px-3 py-2 font-mono font-medium text-zinc-300 tabular">
                  {formatDuration(accessSeconds)}
                </td>
                <td className="px-3 py-2 font-mono font-medium text-zinc-300 tabular">
                  {formatBytes(accessBytesIn)}
                </td>
                <td className="px-3 py-2 font-mono font-medium text-zinc-300 tabular">
                  {formatBytes(accessBytesOut)}
                </td>
                <td className="px-3 py-2">
                  {sessionDelta(
                    accessSessions,
                    previous.byAccessType.reduce(
                      (sum, row) => sum + row.sessions,
                      0,
                    ),
                  )}
                </td>
              </tr>
            </Table>

            <p className="mt-3 text-[12px] text-zinc-500">
              {busiestAccess && accessBytes > 0n
                ? `${ACCESS_LABELS[busiestAccess.accessType] ?? busiestAccess.accessType} carried ${formatBytes(
                    (busiestAccess.current?.bytesIn ?? 0n) +
                      (busiestAccess.current?.bytesOut ?? 0n),
                  )} of the ${formatBytes(accessBytes)} — ${Math.round(
                    Number(
                      (((busiestAccess.current?.bytesIn ?? 0n) +
                        (busiestAccess.current?.bytesOut ?? 0n)) *
                        1000n) /
                        accessBytes,
                    ) / 10,
                  )}% of the traffic in the window.`
                : "No access type carried anything in this window."}
            </p>
          </>
        )}
      </Card>
    </>
  );
}

/**
 * The line under the decision badge.
 *
 * The badge says which side of the cap the subscriber is on; this says how
 * far, in the units the operator would say it out loud. A raw byte count
 * from the policy is not that.
 */
function decisionDetail(row: FairUseRow): string {
  if (row.state === "over") {
    const action = row.policyAction === "throttle"
      ? `the policy throttles to ${row.throttleDownloadKbps} kbps down / ${row.throttleUploadKbps} kbps up`
      : row.policyAction === "monitor_only"
        ? "monitor-only policy · speed unchanged"
        : "no enforcement configured for this package/access type";
    return `Over by ${formatBytes(row.overBytes ?? 0n)} · ${action}`;
  }
  if (row.state === "throttled") {
    const download = row.throttle?.kbps ?? row.throttleDownloadKbps;
    const upload = row.throttle?.uploadKbps ?? row.throttleUploadKbps;
    return `Throttled to ${download} kbps down / ${upload} kbps up`;
  }
  if (row.state === "unlimited") {
    return "No cap on this plan";
  }
  if (row.state === "unmeasured") {
    return "No rollup for the current period";
  }
  return "Inside the allowance";
}

/**
 * Bytes, as megabytes, for the chart's geometry.
 *
 * The figure is a position on a line, not an amount, so it is allowed to
 * be a number. The rounding is to a tenth of a megabyte, which is far
 * finer than the width of the line it is drawn on.
 */
function toMegabytes(bytes: bigint): number {
  return Number((bytes * 10n) / (1024n * 1024n)) / 10;
}

/** Connected time, in the words an operator uses. */
function formatDuration(seconds: bigint | number): string {
  const total = Number(seconds);
  if (!Number.isFinite(total) || total <= 0) return "0 s";

  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);

  if (days > 0) return hours > 0 ? `${days} d ${hours} h` : `${days} d`;
  if (hours > 0) return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
  if (minutes > 0) return `${minutes} min`;
  return `${Math.floor(total)} s`;
}

/**
 * The change in sessions against the window before.
 *
 * A window with nothing in it has no change to report: the percentage would
 * be an infinity or a lie, and neither helps anybody.
 */
function sessionDelta(current: number, before: number) {
  if (before === 0 && current === 0) {
    return <span className="text-[11px] text-zinc-600">no change</span>;
  }
  if (before === 0) {
    return (
      <span className="text-[11px] text-emerald-400">new in this window</span>
    );
  }

  const change = Math.round(((current - before) / before) * 100);
  return (
    <DeltaPill
      value={`${Math.abs(change)}%`}
      direction={change > 0 ? "up" : change < 0 ? "down" : "flat"}
      goodWhen="up"
    />
  );
}
