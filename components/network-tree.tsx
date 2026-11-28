import Link from "next/link";
import { Card, EmptyState, Badge } from "@/components/ui";
import { formatMoney } from "@/lib/analytics";
import type { NetworkTree, TreeRouter, TreeSite } from "@/lib/network/site-tree";

/**
 * The network, as a tree of places.
 *
 * THE ONE THING THIS SCREEN HAS TO DO
 *
 * Put the town next to the address.
 *
 * "10.44.0.2" is a number. "10.44.0.2 — Westlands" is a place an
 * operator can send a technician to. So every line that shows a
 * router's address also shows the place it serves, and the place is the
 * heading the router sits under, and the router's own detail page opens
 * with the same sentence.
 *
 * WHY THE COUNTS ARE LABELLED WITH THEIR BASIS
 *
 * The subscriber count on a router row is sometimes the router's own and
 * sometimes the place's, and the two mean different things. So the row
 * says which one it is: "on this router" when the platform has seen
 * those customers connect through it, and "at this place" when it has
 * not seen anybody and the number is the place's.
 *
 * A number without its basis is a claim the operator cannot check.
 */

/** The wiring state of a router, in the console's words. */
function WiringBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; tone: string }> = {
    wired: {
      label: "wired",
      tone: "border-emerald-500/20 bg-emerald-500/10 text-emerald-400",
    },
    broken: {
      label: "not wired",
      tone: "border-rose-500/20 bg-rose-500/10 text-rose-500",
    },
    unknown: {
      label: "not checked",
      tone: "border-zinc-700 bg-zinc-800/60 text-zinc-400",
    },
  };

  const entry = map[status] ?? map.unknown!;

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${entry.tone}`}
    >
      {entry.label}
    </span>
  );
}

/**
 * When the platform last looked at the router.
 *
 * Two different checks exist and they are not the same thing: the WIRING
 * check reads the router's RADIUS configuration back, and the REACH
 * check asks the router whether it is there at all. Both are reported,
 * because an operator asking "when did you last check?" means one of
 * them and the screen should not have to guess which.
 */
function LastChecked({ router }: { router: TreeRouter }) {
  const wiring = router.lastVerifiedAt;
  const reach = router.healthCheckedAt;

  if (!wiring && !reach) {
    return <span className="text-zinc-500">never checked</span>;
  }

  const stamp = (date: Date | null) =>
    date ? date.toISOString().slice(0, 16).replace("T", " ") : null;

  return (
    <div className="font-mono text-[12px] text-zinc-500">
      {wiring ? <div>wiring {stamp(wiring)}</div> : null}
      {reach ? <div>reachable {stamp(reach)}</div> : null}
    </div>
  );
}

/**
 * One router, in the tree.
 */
function RouterRow({
  router,
  places,
}: {
  router: TreeRouter;
  places: Array<{ id: string; name: string }>;
}) {
  return (
    <tr>
      <td className="px-3 py-2">
        <Link
          href={`/dashboard/network/${router.id}`}
          className="text-zinc-100 underline-offset-2 hover:underline"
        >
          {router.name}
        </Link>
        <div className="font-mono text-[10px] text-zinc-500">
          {router.nasName}
        </div>
      </td>

      {/*
        The address, with the place next to it. This is the line the
        whole screen exists for.
      */}
      <td className="px-3 py-2">
        <div className="font-mono text-xs text-zinc-300">
          {router.ipAddress ?? router.nasName}
        </div>
        <div className="text-[12px] text-zinc-500">
          {router.siteName ? (
            <span className="text-zinc-400">{router.siteName}</span>
          ) : (
            <span className="text-zinc-500">no place</span>
          )}
        </div>
      </td>

      <td className="px-3 py-2">
        <div className="flex flex-col items-start gap-1">
          <WiringBadge status={router.wiringStatus} />
          {router.healthStatus !== "unknown" ? (
            <Badge value={router.healthStatus} />
          ) : null}
        </div>
      </td>

      <td className="px-3 py-2">
        <LastChecked router={router} />
      </td>

      <td className="px-3 py-2">
        <div className="font-mono text-zinc-200">{router.subscribers}</div>
        <div className="text-[10px] text-zinc-500">
          {router.basis === "site"
            ? `at ${router.siteName ?? "this place"}`
            : "on this router"}
        </div>
      </td>

      <td className="px-3 py-2 font-mono text-zinc-300">
        {formatMoney(router.revenueMinor)}
        {router.basis === "site" ? (
          <div className="text-[10px] text-zinc-500">the place&apos;s revenue</div>
        ) : null}
      </td>

      <td className="px-3 py-2">
        {/*
          Moving a router is a form post, not a button and a fetch. It
          works without JavaScript, it survives a refresh, and it is the
          same action from three different screens.
        */}
        <form
          method="post"
          action={`/api/network/routers/${router.id}/site`}
          className="flex items-center gap-1.5"
        >
          <input type="hidden" name="returnTo" value="/dashboard/network" />
          <select
            name="siteId"
            defaultValue={router.siteId ?? ""}
            className="rounded-panel border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-300 focus-ring-console focus:border-emerald-500/50"
          >
            <option value="">No place</option>
            {places.map((place) => (
              <option key={place.id} value={place.id}>
                {place.name}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="rounded-panel border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:border-emerald-500/50 hover:text-emerald-400"
          >
            Move
          </button>
        </form>
      </td>
    </tr>
  );
}

/**
 * The whole tree.
 */
export function NetworkTreeView({ tree }: { tree: NetworkTree }) {
  const places = tree.sites.map((site) => ({ id: site.id, name: site.name }));

  if (tree.sites.length === 0 && tree.unattached.length === 0) {
    return (
      <Card
        title="Places"
        description="Every router belongs to a place, so a screen can say which town a customer is in"
      >
        <EmptyState message="No places yet. Add one, and the routers under it will show up here." />
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {tree.sites.map((site) => (
        <SiteGroup key={site.id} site={site} places={places} />
      ))}

      {tree.unattached.length > 0 ? (
        <Card
          title="Routers with no place"
          description="Registered, monitored, and not yet attributed to a town"
          tone="attention"
        >
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-800 text-left text-[11px] uppercase tracking-wide text-zinc-500">
                  <th className="px-3 py-2 font-medium">Router</th>
                  <th className="px-3 py-2 font-medium">Address</th>
                  <th className="px-3 py-2 font-medium">Wiring</th>
                  <th className="px-3 py-2 font-medium">Last check</th>
                  <th className="px-3 py-2 font-medium">Subscribers</th>
                  <th className="px-3 py-2 font-medium">Revenue</th>
                  <th className="px-3 py-2 font-medium">Place</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {tree.unattached.map((router) => (
                  <RouterRow key={router.id} router={router} places={places} />
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
    </div>
  );
}

/**
 * One place, with the routers under it.
 */
function SiteGroup({
  site,
  places,
}: {
  site: TreeSite;
  places: Array<{ id: string; name: string }>;
}) {
  return (
    <Card
      title={site.name}
      description={
        [
          site.code,
          site.region,
          site.address,
          `${site.routers.length} router${site.routers.length === 1 ? "" : "s"}`,
        ]
          .filter(Boolean)
          .join(" · ")
      }
      action={
        <Link
          href={`/dashboard/sites/${site.id}/subscribers`}
          className="text-[11px] text-zinc-400 hover:text-emerald-400"
        >
          Subscribers
        </Link>
      }
    >
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Figure label="Subscribers" value={String(site.subscribers)} />
        <Figure label="Revenue" value={formatMoney(site.revenueMinor)} />
        <Figure
          label="Routers"
          value={`${site.routersOnline}/${site.routers.length}`}
          tone={
            site.routersOffline > 0
              ? "text-rose-500"
              : site.routersOnline > 0
                ? "text-emerald-400"
                : "text-zinc-400"
          }
        />
        <Figure label="Routers offline" value={String(site.routersOffline)} />
      </div>

      {site.routers.length === 0 ? (
        <EmptyState message="No router is registered at this place, so nothing here is being monitored." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-800 text-left text-[11px] uppercase tracking-wide text-zinc-500">
                <th className="px-3 py-2 font-medium">Router</th>
                <th className="px-3 py-2 font-medium">Address</th>
                <th className="px-3 py-2 font-medium">Wiring</th>
                <th className="px-3 py-2 font-medium">Last check</th>
                <th className="px-3 py-2 font-medium">Subscribers</th>
                <th className="px-3 py-2 font-medium">Revenue</th>
                <th className="px-3 py-2 font-medium">Move</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {site.routers.map((router) => (
                <RouterRow key={router.id} router={router} places={places} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/**
 * A figure on the place's band.
 */
function Figure({
  label,
  value,
  tone = "text-zinc-200",
}: {
  label: string;
  value: string;
  tone?: string;
}) {
  return (
    <div className="rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2">
      <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
        {label}
      </div>
      <div className={`mt-1 font-mono text-sm tabular ${tone}`}>{value}</div>
    </div>
  );
}
