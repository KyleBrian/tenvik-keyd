import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { resolveRouter } from "@/lib/network/router-target";
import { RouterOsClient } from "@/lib/network/routeros";

export const dynamic = "force-dynamic";

/**
 * The live hotspot state of one router, read over the RouterOS API.
 *
 * Read-only, and useful before a change: the console needs the interface
 * names the router actually has, and whether a hotspot is already running.
 */
export async function GET(req: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const nasDeviceId = new URL(req.url).searchParams.get("nasDeviceId")?.trim();
  if (!nasDeviceId) {
    return json({ error: "which router?" }, { status: 400 });
  }

  const resolved = await resolveRouter(auth.session.tenantId, nasDeviceId);
  if (!resolved.ok) {
    return json({ error: resolved.error, detail: resolved.detail }, { status: resolved.status });
  }

  const router = resolved.router;
  const client = new RouterOsClient({
    host: router.host,
    username: router.username,
    password: router.password,
    timeoutMs: 10000,
  });

  try {
    await client.login();
    const live = await client.readHotspotLive();
    return json({
      ok: true,
      router: { id: router.id, name: router.name, host: router.host },
      ...live,
    });
  } catch (error) {
    return json(
      {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "the router did not answer the RouterOS API",
      },
      { status: 502 },
    );
  } finally {
    client.close();
  }
}
