import Link from "next/link";
import { DETAIL_TABS } from "@/lib/console/tabs";

const LABELS: Record<string, string> = {
  overview: "Overview",
  billing: "Billing",
  network: "Network",
  edit: "Edit",
};

/**
 * The tabs on the subscriber detail page.
 *
 * These are links, not client state. The page therefore works without
 * JavaScript, every tab has an address, and a tab survives a reload and
 * can be pasted into a message to a colleague.
 *
 * The page used to be ten cards stacked down the screen, so the reader
 * scrolled to find anything. The tabs split it by what the reader came
 * for: who they are, what they owe, what the network knows, and the
 * fields that can be changed.
 */
export function DetailTabs({ id, active }: { id: string; active: string }) {
  return (
    <nav
      aria-label="Subscriber detail sections"
      className="flex gap-6 overflow-x-auto border-b border-zinc-800"
    >
      {DETAIL_TABS.map((tab) => (
        <Link
          key={tab}
          href={`/dashboard/subscribers/${id}?tab=${tab}`}
          aria-current={tab === active ? "page" : undefined}
          className={`-mb-px whitespace-nowrap border-b-2 pb-3 pt-1 text-[13.5px] font-medium transition-colors ${
            tab === active
              ? "border-emerald-500 text-zinc-50"
              : "border-transparent text-zinc-500 hover:text-zinc-100"
          }`}
        >
          {LABELS[tab]}
        </Link>
      ))}
    </nav>
  );
}
