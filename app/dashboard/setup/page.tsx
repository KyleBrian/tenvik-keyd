import Link from "next/link";

import { requireStaff } from "@/lib/auth";
import { readSetupState } from "@/lib/console/setup-state";
import { ConnectFlow } from "@/components/console/connect-flow";
import { PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

/**
 * Connect.
 *
 * This used to be six numbered steps, each with a sentence of prose and
 * two of them optional, which read as a long job and confirmed nothing.
 * It is three acts now, and every one of them is settled by something the
 * platform observed.
 */
export default async function SetupPage() {
  const session = await requireStaff("/dashboard/setup");
  const state = await readSetupState(session.tenantId);

  return (
    <>
      <PageHeader
        title="Connect"
        description={
          state.act === "done"
            ? "Everything is on the network."
            : "Three things, then your first customer is online."
        }
        action={
          <Link
            href="/dashboard/network/guide"
            className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
          >
            Router setup guide
          </Link>
        }
      />
      <ConnectFlow initial={state} />
    </>
  );
}
