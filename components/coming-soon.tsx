import Link from "next/link";
import { Card } from "@/components/ui";

export function ComingSoon({
  title,
  description,
  area,
  href = "/dashboard",
}: {
  title: string;
  description: string;
  area: string;
  href?: string;
}) {
  return (
    <Card className="border-dashed border-zinc-700 bg-zinc-900" bodyClassName="px-6 py-10 sm:px-10 sm:py-14">
      <div className="mx-auto max-w-xl text-center">
        <span className="inline-flex rounded-full border border-amber-300/20 bg-amber-300/[0.07] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-amber-200">
          {area} · coming soon
        </span>
        <h2 className="mt-5 text-2xl font-semibold tracking-tight text-zinc-50">{title}</h2>
        <p className="mx-auto mt-3 max-w-lg text-sm leading-6 text-zinc-400">{description}</p>
        <Link href={href} className="mt-7 inline-flex rounded-panel border border-white/10 bg-white/[0.06] px-4 py-2.5 text-sm font-medium text-zinc-200 transition hover:border-emerald-300/30 hover:bg-emerald-300/10 hover:text-emerald-200">
          Return to overview
        </Link>
      </div>
    </Card>
  );
}
