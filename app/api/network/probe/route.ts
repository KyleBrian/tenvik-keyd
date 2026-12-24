import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { directRouterAccessFailure } from "@/lib/network/router-target";
import { isAllowedRouterHost, scanRouter } from "@/lib/network/scan";

/**
 * Scan a MikroTik that has not been registered yet.
 *
 * The console asks an operator to type an address and a password, and then
 * tells them whether it worked. Until now the only answer was "the router
 * could not be reached" — there was no way to ask "is this the right
 * address, and what is it running?" before committing to it.
 *
 * This is the scan that answers it. It opens the RouterOS API, logs in, and
 * reports what the router says about itself and how it is currently wired.
 * It changes nothing: the only code in this platform that writes to a router
 * is configureRadius(), and nothing here calls it.
 *
 * The password is never stored and never echoed. It is used for one
 * connection and dropped.
 */
export async function POST(req: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const contentType = req.headers.get("content-type") ?? "";
  let host = "";
  let username = "";
  let password = "";
  let radiusIp: string | null = null;
  let port: number | undefined;

  if (contentType.includes("application/json")) {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    host = String(body.host ?? body.nasName ?? "").trim();
    username = String(body.username ?? "").trim();
    password = String(body.password ?? "");
    radiusIp = body.radiusIp ? String(body.radiusIp).trim() : null;
    port = body.port ? Number.parseInt(String(body.port), 10) : undefined;
  } else {
    const form = await req.formData();
    host = String(form.get("host") ?? form.get("nasName") ?? "").trim();
    username = String(form.get("username") ?? "").trim();
    password = String(form.get("password") ?? "");
    radiusIp = form.get("radiusIp") ? String(form.get("radiusIp")).trim() : null;
    port = form.get("port")
      ? Number.parseInt(String(form.get("port")), 10)
      : undefined;
  }

  if (!host) {
    return json({ error: "which router?" }, { status: 400 });
  }
  if (!username) username = "admin";
  // Empty passwords are passed through to RouterOS for authentication; they
  // are not treated as proof of a successful connection.
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    return json({ error: "that is not a port number" }, { status: 400 });
  }
  if (!isAllowedRouterHost(host)) {
    return json(
      {
        error:
          "that address cannot be scanned. Give the router's own IP address on your network.",
      },
      { status: 400 },
    );
  }

  const existingRouter = await withTenant(auth.session.tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { tenantId: auth.session.tenantId, OR: [{ ipAddress: host }, { nasName: host }] },
      select: { id: true },
    }),
  );
  if (existingRouter) {
    const connectorBlock = await directRouterAccessFailure(auth.session.tenantId, existingRouter.id);
    if (connectorBlock) {
      return json(
        { error: connectorBlock.error, detail: connectorBlock.detail },
        { status: 409 },
      );
    }
  }

  const scan = await scanRouter({
    host,
    port,
    username,
    password,
    radiusIp,
    timeoutMs: 8000,
  });

  // The scan reports what it found. It never reports the password, and it
  // never reports the shared secret, because neither was an input.
  //
  // A failed scan is still a successful probe: the endpoint did its job and
  // the answer is "that did not work". The body carries the reason.
  return json(scan);
}
