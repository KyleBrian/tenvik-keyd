import Link from "next/link";
import { IpPoolsPanel } from "@/components/network-operations/ip-pools-panel";
import { RouterAccountsPanel } from "@/components/network-operations/router-accounts-panel";
import { ProvisioningPanel } from "@/components/network-operations/provisioning-panel";

export const dynamic = "force-dynamic";

const VIEWS = [
  { id: "addressing", label: "IP pools" },
  { id: "router-accounts", label: "Router accounts" },
  { id: "provisioning", label: "Provisioning" },
] as const;

type View = (typeof VIEWS)[number]["id"];

export default async function NetworkOperationsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; pool?: string; error?: string; added?: string; allocated?: string }>;
}) {
  const params = await searchParams;
  const requested = params.view;
  const view: View = VIEWS.some((item) => item.id === requested)
    ? (requested as View)
    : "addressing";

  return (
    <>
      <header className="mb-5">
        <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-emerald-500">NETWORK OPERATIONS</p>
        <h1 className="mt-1 font-display text-[26px] font-semibold tracking-[-.035em] text-zinc-100">Addressing & provisioning</h1>
        <p className="mt-1 max-w-2xl text-[13px] text-zinc-500">
          Manage address capacity, reconcile router accounts and monitor whether subscriber access has reached the network.
        </p>
      </header>

      <nav aria-label="Network operations sections" className="mb-5 flex flex-wrap gap-1 border-b border-zinc-800">
        {VIEWS.map((item) => {
          const active = item.id === view;
          return (
            <Link
              key={item.id}
              href={`/dashboard/network-operations?view=${item.id}`}
              aria-current={active ? "page" : undefined}
              className={`-mb-px border-b-2 px-3 py-3 text-[12.5px] font-medium transition-colors ${active ? "border-emerald-400 text-zinc-100" : "border-transparent text-zinc-500 hover:text-zinc-200"}`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="min-w-0">
        {view === "addressing" ? (
          <IpPoolsPanel searchParams={Promise.resolve({
            pool: params.pool,
            error: params.error,
            added: params.added,
            allocated: params.allocated,
          })} />
        ) : view === "router-accounts" ? (
          <RouterAccountsPanel />
        ) : (
          <ProvisioningPanel />
        )}
      </div>
    </>
  );
}
