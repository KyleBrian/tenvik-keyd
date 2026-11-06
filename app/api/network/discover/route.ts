import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { expandRange, scanNetwork } from "@/lib/network/discover";

export const dynamic = "force-dynamic";

/**
 * Find the routers on the operator's own network.
 *
 * The platform sweeps a private range for the RouterOS API and reports what
 * answered. Nothing is written to anything, and no credential is needed: a
 * router is recognised by the way it answers, not by being let in.
 *
 * The range is refused unless it is inside the private ranges where routers
 * live. A sweep is an outbound connection to every address in a range, and a
 * range on somebody else's network is not ours to sweep.
 */
export async function POST(req: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let range = "";
  const contentType = req.headers.get("content-type") ?? "";

  if (contentType.includes("application/json")) {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    range = String(body.range ?? body.cidr ?? "").trim();
  } else {
    const form = await req.formData();
    range = String(form.get("range") ?? form.get("cidr") ?? "").trim();
  }

  if (!range) {
    return json({ error: "which network should I look at?" }, { status: 400 });
  }

  // expandRange refuses anything that is not a private range, so the refusal
  // is decided in one place and the sweep cannot be talked into another one.
  const expanded = expandRange(range);
  if (!expanded) {
    return json(
      {
        error:
          "give a range on your own network, like 192.168.1.0/24 — addresses outside the private ranges are not scanned.",
      },
      { status: 400 },
    );
  }

  const result = await scanNetwork(expanded.range);

  return json(result);
}
