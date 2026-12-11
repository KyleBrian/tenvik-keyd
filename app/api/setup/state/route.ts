import { NextResponse } from "next/server";
import { z } from "zod";
import { apiStaff } from "@/lib/auth";
import {
  completeSetup,
  readSetupState,
  skipMpesaInSetup,
  skipPppoeInSetup,
  skipHotspotInSetup,
} from "@/lib/console/setup-state";

export const dynamic = "force-dynamic";

const Action = z.object({
  action: z.enum([
    "skip-mpesa",
    "skip-pppoe",
    "skip-hotspot",
    "complete",
  ]),
}).strict();

/**
 * The setup run, for the Connect screen and the dock.
 *
 * It is one endpoint because there is one evaluator: both callers show the
 * same steps in different sizes, and a step that is done in one of them is
 * done in the other.
 */
export async function GET() {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  return NextResponse.json(await readSetupState(session.tenantId), {
    headers: { "cache-control": "private, no-store" },
  });
}

export async function POST(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const parsed = Action.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "unknown action" }, { status: 400 });
  }

  if (parsed.data.action === "skip-mpesa") {
    await skipMpesaInSetup(session.tenantId);
  } else if (parsed.data.action === "skip-pppoe") {
    await skipPppoeInSetup(session.tenantId);
  } else if (parsed.data.action === "skip-hotspot") {
    await skipHotspotInSetup(session.tenantId);
  } else {
    await completeSetup(session.tenantId);
  }

  return NextResponse.json(await readSetupState(session.tenantId), {
    headers: { "cache-control": "private, no-store" },
  });
}
