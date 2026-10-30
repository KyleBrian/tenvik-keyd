import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";

/**
 * Where this operator's FreeRADIUS server is.
 *
 * The platform pushes this address to every MikroTik it wires up, so a
 * router that points at the wrong RADIUS server fails every login with no
 * obvious cause. An operator with more than one router can override it per
 * router; this is the default.
 *
 * The shared secret is not here. It belongs to the router — each NAS has
 * its own, the same one FreeRADIUS has for that client — and it is stored
 * on the router's row, encrypted.
 */
export async function GET() {
  const auth = await apiPermission("viewNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  const tenant = await withTenant(session.tenantId, (tx) =>
    tx.tenant.findUnique({
      where: { id: session.tenantId },
      select: { id: true, name: true, radiusServerIp: true },
    }),
  );

  return json({
    radiusServerIp: tenant?.radiusServerIp ?? null,
    name: tenant?.name ?? null,
  });
}

export async function POST(req: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  const form = await req.formData();
  const raw = form.get("radiusServerIp");
  const value = typeof raw === "string" ? raw.trim() : "";

  if (value.length === 0) {
    return json({ error: "the address cannot be empty" }, { status: 400 });
  }
  // An address, not a URL. The platform puts it in a /radius entry.
  if (!/^[A-Za-z0-9._:-]+$/.test(value)) {
    return json(
      { error: "that is not an address or a hostname" },
      { status: 400 },
    );
  }

  const tenant = await withTenant(session.tenantId, (tx) =>
    tx.tenant.update({
      where: { id: session.tenantId },
      data: { radiusServerIp: value },
      select: { radiusServerIp: true },
    }),
  );

  return json({ radiusServerIp: tenant.radiusServerIp });
}
