import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { withTenant } from "@/lib/db";
import { probeHost } from "@/lib/network/discovery/collectors";
import { isAllowedRouterHost } from "@/lib/network/scan";
import { toDeviceView } from "@/lib/network/discovery/engine";

export const dynamic = "force-dynamic";

/**
 * Identify one device.
 *
 * A device found in a neighbour table comes with a name and maybe an
 * address. A device found by a sweep comes with an address and nothing
 * else. This endpoint goes and asks the device itself: does it speak the
 * RouterOS API, what model is it, what version is it running, and what
 * else is listening?
 *
 * It uses no credential and writes nothing to the device. It is the same
 * probe the sweep uses, aimed at one address.
 *
 * THE ADDRESS IS CHECKED
 *
 * A probe opens an outbound connection to an address the caller chose,
 * which is the shape of a request forgery problem. The genuine target is
 * a device on the operator's own network, so the private ranges are
 * allowed — they have to be — and the link-local range is refused,
 * because that is where a cloud instance's metadata service lives.
 */
export async function POST(request: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: auth.session.tenantId,
  });
  if (limited) return limited;

  const tenantId = auth.session.tenantId;

  const contentType = request.headers.get("content-type") ?? "";
  let deviceId = "";
  let host = "";

  if (contentType.includes("application/json")) {
    const body = (await request.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    deviceId = String(body.deviceId ?? body.id ?? "").trim();
    host = String(body.host ?? body.ipAddress ?? "").trim();
  } else {
    const form = await request.formData();
    deviceId = String(form.get("deviceId") ?? "").trim();
    host = String(form.get("host") ?? "").trim();
  }

  // A device in the discovery list: probe the address it was found at.
  if (deviceId) {
    const device = await withTenant(tenantId, (tx) =>
      tx.discoveredDevice.findFirst({
        where: { id: deviceId, tenantId },
      }),
    );

    if (!device) {
      return json(
        { error: "that device is not in the discovery list" },
        { status: 404 },
      );
    }

    if (!device.ipAddress) {
      return json(
        {
          error:
            "this device has no address, so there is nothing to probe — it may have been found by name alone",
        },
        { status: 400 },
      );
    }

    host = device.ipAddress;
  }

  if (!host) {
    return json({ error: "which device?" }, { status: 400 });
  }

  if (!isAllowedRouterHost(host)) {
    return json(
      {
        error:
          "that address cannot be probed. Give the device's own IP address on your network.",
      },
      { status: 400 },
    );
  }

  const outcome = await probeHost(host);

  // The probe found nothing. That is a real answer, not a failure of the
  // endpoint: the device did not answer as a MikroTik.
  if (outcome.observations.length === 0) {
    return json(
      {
        ok: false,
        host,
        detail: outcome.detail,
        error: outcome.detail,
      },
      { status: 404 },
    );
  }

  const observation = outcome.observations[0]!;
  const capabilities = observation.capabilities ?? [];
  const manageable =
    capabilities.includes("api") || capabilities.includes("api-ssl");

  // What was learned is written back onto the discovery record, so the
  // next person to look at the list sees it without probing again.
  if (deviceId) {
    await withTenant(tenantId, (tx) =>
      tx.discoveredDevice.update({
        where: { id: deviceId },
        data: {
          model: observation.model ?? undefined,
          osVersion: observation.osVersion ?? undefined,
          apiPort: observation.apiPort ?? undefined,
          apiProtocol: observation.apiProtocol ?? undefined,
          webPort: observation.webPort ?? undefined,
          sshPort: observation.sshPort ?? undefined,
          openPorts: observation.openPorts,
          capabilities,
          lastProbedAt: new Date(),
          status: manageable ? "discovered" : "unsupported",
          statusReason: manageable
            ? null
            : "this device does not speak the RouterOS API, so the platform cannot manage it",
        },
      }),
    );
  }

  const updated = deviceId
    ? await withTenant(tenantId, (tx) =>
        tx.discoveredDevice.findFirst({ where: { id: deviceId, tenantId } }),
      )
    : null;

  return json({
    ok: true,
    host,
    detail: outcome.detail,
    device: updated ? toDeviceView(updated) : null,
    capabilities,
    openPorts: observation.openPorts,
    model: observation.model,
    osVersion: observation.osVersion,
  });
}
