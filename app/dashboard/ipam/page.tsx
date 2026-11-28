import { requireStaff } from "@/lib/auth";
import { poolsWithState, allocationsFor } from "@/lib/ipam";
import { Card, Table, PageHeader, EmptyState, Badge } from "@/components/ui";

export const dynamic = "force-dynamic";

/**
 * IP pools and the addresses in them.
 *
 * This screen used to be read-only: it displayed the pools and nothing
 * could change them. The platform's `nextOffset` existed to track the
 * next free address and nothing ever moved it, so a customer on a static
 * plan had no address at all.
 *
 * Now the pools can be created and edited, and addresses can be
 * allocated and released. The capacity column is the point of it — a
 * pool with four addresses left and three hundred subscribers on it is a
 * problem the operator should see before the addresses run out, not
 * after.
 *
 * THE FORMS ARE SERVER FORMS, NOT CLIENT COMPONENTS
 *
 * A pool can be created and a subscriber can be assigned an address with
 * JavaScript switched off. That matters for a console an operator opens
 * on a phone in a server room with one bar of signal, and it matters
 * because a form that only works with JavaScript silently stops working
 * the first time a script fails to load.
 */
export default async function IpamPage({
  searchParams,
}: {
  searchParams: Promise<{
    pool?: string;
    error?: string;
    added?: string;
    allocated?: string;
  }>;
}) {
  const session = await requireStaff("/dashboard/ipam");
  const params = await searchParams;

  const pools = await poolsWithState(session.tenantId);

  // The selected pool's allocations. The default is the first one, so
  // the screen shows something useful without a click.
  const selectedPoolId = params.pool ?? pools[0]?.id ?? null;
  const allocations = selectedPoolId
    ? await allocationsFor(session.tenantId, selectedPoolId, true)
    : [];

  const selectedPool = pools.find((pool) => pool.id === selectedPoolId);

  return (
    <>
      <PageHeader
        title="IP pools"
        description="Address space allocated to each service type"
      />

      {params.error ? (
        <div className="mb-4 rounded-panel border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-400">
          {params.error}
        </div>
      ) : null}

      {params.added ? (
        <div className="mb-4 rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400">
          The pool was saved.
        </div>
      ) : null}

      {params.allocated ? (
        <div className="mb-4 rounded-panel border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400">
          {params.allocated} was allocated.
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <div className="space-y-4">
          <Card title="Pools">
            {pools.length === 0 ? (
              <EmptyState message="No IP pools defined." />
            ) : (
              <Table
                headers={[
                  "Pool",
                  "CIDR",
                  "Gateway",
                  "DNS",
                  "Capacity",
                  "Free",
                  "Status",
                ]}
              >
                {pools.map((pool) => {
                  const selected = pool.id === selectedPoolId;

                  return (
                    <tr
                      key={pool.id}
                      className={selected ? "bg-zinc-800/40" : undefined}
                    >
                      <td className="px-3 py-2">
                        {/*
                          A form rather than a link, because the pool
                          selection is a filter and a filter is a GET —
                          and because a link with a query string in it
                          breaks the route registry's link check.
                        */}
                        <form method="get" action="/dashboard/ipam">
                          <input
                            type="hidden"
                            name="pool"
                            value={pool.id}
                          />
                          <button
                            type="submit"
                            className="text-zinc-100 underline-offset-2 hover:underline"
                          >
                            {pool.name}
                          </button>
                        </form>
                        <div className="text-[11px] capitalize text-zinc-500">
                          {pool.purpose}
                        </div>
                      </td>
                      <td className="px-3 py-2 font-mono text-zinc-300">
                        {pool.cidr}
                      </td>
                      <td className="px-3 py-2 font-mono text-zinc-500">
                        {pool.gateway ?? "—"}
                      </td>
                      <td className="px-3 py-2 font-mono text-zinc-500">
                        {pool.dns ?? "—"}
                      </td>
                      <td className="px-3 py-2 font-mono text-zinc-300">
                        {pool.capacity}
                      </td>
                      <td className="px-3 py-2 font-mono">
                        {/*
                          The free count is the number that matters, and
                          it is coloured when it gets tight. A pool that
                          is about to run out is a support ticket waiting
                          to happen.
                        */}
                        <span
                          className={
                            pool.available === 0
                              ? "text-rose-500"
                              : pool.available < pool.capacity * 0.1
                                ? "text-amber-500"
                                : "text-zinc-300"
                          }
                        >
                          {pool.available}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <Badge value={pool.isActive ? "active" : "disabled"} />
                      </td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Card>

          <Card title="Add a pool">
            <form
              method="post"
              action="/api/network/resources?resource=pools"
              className="grid gap-3 sm:grid-cols-2"
            >
              <div className="sm:col-span-1">
                <label
                  htmlFor="name"
                  className="block text-[11px] font-medium uppercase tracking-wide text-zinc-500"
                >
                  Name
                </label>
                <input
                  id="name"
                  name="name"
                  required
                  placeholder="pppoe-core"
                  className="mt-1 w-full rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 focus-ring-console placeholder:text-zinc-500 focus:border-emerald-600/60"
                />
              </div>

              <div className="sm:col-span-1">
                <label
                  htmlFor="cidr"
                  className="block text-[11px] font-medium uppercase tracking-wide text-zinc-500"
                >
                  CIDR
                </label>
                <input
                  id="cidr"
                  name="cidr"
                  required
                  placeholder="10.10.0.1/24"
                  className="mt-1 w-full rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-sm text-zinc-100 focus-ring-console placeholder:text-zinc-500 focus:border-emerald-600/60"
                />
              </div>

              <div>
                <label
                  htmlFor="gateway"
                  className="block text-[11px] font-medium uppercase tracking-wide text-zinc-500"
                >
                  Gateway
                </label>
                <input
                  id="gateway"
                  name="gateway"
                  placeholder="10.10.0.1"
                  className="mt-1 w-full rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-sm text-zinc-100 focus-ring-console placeholder:text-zinc-500 focus:border-emerald-600/60"
                />
              </div>

              <div>
                <label
                  htmlFor="dns"
                  className="block text-[11px] font-medium uppercase tracking-wide text-zinc-500"
                >
                  DNS
                </label>
                <input
                  id="dns"
                  name="dns"
                  placeholder="1.1.1.1, 8.8.8.8"
                  className="mt-1 w-full rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-sm text-zinc-100 focus-ring-console placeholder:text-zinc-500 focus:border-emerald-600/60"
                />
              </div>

              <div>
                <label
                  htmlFor="purpose"
                  className="block text-[11px] font-medium uppercase tracking-wide text-zinc-500"
                >
                  Purpose
                </label>
                <select
                  id="purpose"
                  name="purpose"
                  defaultValue="pppoe"
                  className="mt-1 w-full rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 focus-ring-console focus:border-emerald-600/60"
                >
                  {["pppoe", "hotspot", "static", "management"].map(
                    (purpose) => (
                      <option key={purpose} value={purpose}>
                        {purpose}
                      </option>
                    ),
                  )}
                </select>
              </div>

              <div className="flex items-end">
                <button
                  type="submit"
                  className="rounded-panel bg-emerald-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500"
                >
                  Save the pool
                </button>
              </div>
            </form>

            <p className="mt-3 text-[12px] leading-relaxed text-zinc-500">
              A pool that overlaps another one is allowed, but the platform
              says so — an address could be handed out twice. Fix the
              overlap before you push the plan to a router.
            </p>
          </Card>
        </div>

        <div className="space-y-4">
          <Card
            title={
              selectedPool ? `Addresses — ${selectedPool.name}` : "Addresses"
            }
            description={
              selectedPool
                ? `${selectedPool.range ?? selectedPool.cidr} · ${selectedPool.allocated} of ${selectedPool.capacity} in use`
                : "Select a pool to see its addresses."
            }
          >
            {!selectedPool ? (
              <EmptyState message="No pool selected." />
            ) : (
              <>
                {allocations.length > 0 ? (
                  <Table headers={["Address", "Purpose", "Customer", "Status"]}>
                    {allocations.map((allocation) => (
                      <tr key={allocation.id}>
                        <td className="px-3 py-2 font-mono text-zinc-200">
                          {allocation.address}
                        </td>
                        <td className="px-3 py-2 text-zinc-400 capitalize">
                          {allocation.purpose}
                        </td>
                        <td className="px-3 py-2 text-zinc-300">
                          {allocation.customerName ?? "—"}
                        </td>
                        <td className="px-3 py-2">
                          <Badge
                            value={
                              allocation.releasedAt ? "released" : "in use"
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </Table>
                ) : (
                  <EmptyState message="No addresses have been allocated from this pool." />
                )}

                <form
                  method="post"
                  action="/api/network/resources?resource=allocations"
                  className="mt-4 flex flex-wrap items-end gap-3 border-t border-zinc-800 pt-4"
                >
                  <input
                    type="hidden"
                    name="poolId"
                    value={selectedPool.id}
                  />

                  <div className="min-w-[160px] flex-1">
                    <label
                      htmlFor="description"
                      className="block text-[11px] font-medium uppercase tracking-wide text-zinc-500"
                    >
                      For
                    </label>
                    <input
                      id="description"
                      name="description"
                      placeholder="Static assignment"
                      className="mt-1 w-full rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 focus-ring-console placeholder:text-zinc-500 focus:border-emerald-600/60"
                    />
                  </div>

                  <button
                    type="submit"
                    className="rounded-panel bg-emerald-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-500"
                  >
                    Allocate the next address
                  </button>
                </form>

                <p className="mt-3 text-[12px] leading-relaxed text-zinc-500">
                  {selectedPool.available} address
                  {selectedPool.available === 1 ? "" : "es"} free. A
                  released address is kept on the record rather than
                  deleted, so it does not come back into use while a
                  router is still configured with it.
                </p>
              </>
            )}
          </Card>

          <Card title="Push the plan to a router">
            <p className="text-sm leading-relaxed text-zinc-400">
              The pools above are the plan. They are pushed to a router
              through <span className="font-mono">/ip pool</span>,{" "}
              <span className="font-mono">/ip dhcp-server</span> and{" "}
              <span className="font-mono">/ip dns</span> — so the router
              hands out the addresses the console shows, rather than
              whatever was configured by hand.
            </p>
            <p className="mt-3 text-sm leading-relaxed text-zinc-400">
              Push them from the MikroTik screen. The apply is idempotent,
              so running it twice leaves the router in the same state as
              running it once.
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}
