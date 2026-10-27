import { requireStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { Card, Table, PageHeader, EmptyState, Stat } from "@/components/ui";
import { formatMoney } from "@/lib/analytics";

export const dynamic = "force-dynamic";

export default async function UsagePage() {
  const session = await requireStaff("/dashboard/usage");
  const rollups = await withTenant(session.tenantId, (tx) =>
    tx.usageRollup.findMany({
      orderBy: { updatedAt: "desc" },
      take: 100,
    }),
  );

  const totalBytes = rollups.reduce(
    (s, r) => s + r.inputOctets + r.outputOctets,
    0n,
  );
  const totalSeconds = rollups.reduce((s, r) => s + r.sessionSeconds, 0);

  return (
    <>
      <PageHeader
        title="Usage & FUP"
        description="Period-bucketed consumption and fair-use enforcement"
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Subscribers metered" value={rollups.length} />
        <Stat
          label="Data consumed"
          value={`${Number(totalBytes / (1024n * 1024n * 1024n))} GB`}
        />
        <Stat
          label="Session time"
          value={`${Math.round(totalSeconds / 3600)} h`}
        />
        <Stat
          label="Fair-use enforcement"
          value="Rejection on next auth"
          tone="warn"
        />
      </div>

      <Card>
        {rollups.length === 0 ? (
          <EmptyState message="No usage recorded yet. Usage rollups are built from RADIUS accounting data." />
        ) : (
          <Table headers={["RADIUS user", "Period", "Down", "Up", "Total", "Time"]}>
            {rollups.map((r) => {
              const total = r.inputOctets + r.outputOctets;
              return (
                <tr key={r.id}>
                  <td className="px-3 py-2 font-mono text-zinc-200">
                    {r.username}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-500">
                    {r.periodStart.toISOString().slice(0, 10)}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {formatBytes(r.inputOctets)}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {formatBytes(r.outputOctets)}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-300">
                    {formatBytes(total)}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-400">
                    {Math.round(r.sessionSeconds / 60)} min
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      <p className="mt-3 text-xs text-zinc-600">
        Fair-use is enforced by FreeRADIUS sqlcounter, which returns reject at
        authorization time. A subscriber already connected keeps their session
        until they reconnect — the current session is never cut by a counter.
      </p>
    </>
  );
}

function formatBytes(bytes: bigint): string {
  const gb = bytes / (1024n * 1024n * 1024n);
  if (gb > 0n) return `${Number(gb)} GB`;
  const mb = bytes / (1024n * 1024n);
  if (mb > 0n) return `${Number(mb)} MB`;
  return `${Number(bytes)} B`;
}
