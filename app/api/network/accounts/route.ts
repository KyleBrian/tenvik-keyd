import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { resolveRouter } from "@/lib/network/router-target";
import { RouterOsClient, RouterOsError } from "@/lib/network/routeros";
import {
  readAccessAccounts,
  reconcileAccounts,
  type ExpectedAccount,
} from "@/lib/network/accounts";

/**
 * The access accounts on a router.
 *
 * Two things happen here and they are deliberately separate:
 *
 *   GET   reads the router and compares it against what the platform
 *         expects. It writes nothing. It is the answer to "is the router in
 *         step with the database", which is a question nobody could ask
 *         before.
 *
 *   POST  changes the router. Every write is one explicit act with one
 *         account named in it, and every one of them is reported back with
 *         what the router actually said.
 *
 * The passwords are write-only. They go to the router and are not stored,
 * not echoed, and not returned.
 */

async function expectedAccounts(
  tenantId: string,
): Promise<ExpectedAccount[]> {
  return withTenant(tenantId, (tx) =>
    tx.subscription.findMany({
      where: {
        tenantId,
        status: { in: ["active", "trial", "grace", "pending"] },
      },
      select: {
        id: true,
        radiusUsername: true,
        accessType: true,
        status: true,
        customer: { select: { fullName: true } },
        plan: { select: { name: true, downloadKbps: true, uploadKbps: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
  ).then((rows) =>
    rows.map((row) => ({
      name: row.radiusUsername,
      kind: row.accessType === "hotspot" ? "hotspot" : "pppoe",
      subscriptionId: row.id,
      customerName: row.customer.fullName,
      planName: row.plan.name,
      downloadKbps: row.plan.downloadKbps,
      uploadKbps: row.plan.uploadKbps,
      status: row.status,
    })),
  );
}

export async function GET(req: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const url = new URL(req.url);
  const nasDeviceId = url.searchParams.get("nasDeviceId") ?? "";
  if (!nasDeviceId) {
    return json({ error: "which router?" }, { status: 400 });
  }

  const resolved = await resolveRouter(auth.session.tenantId, nasDeviceId);
  if (!resolved.ok) {
    return json(
      { error: resolved.error, detail: resolved.detail },
      { status: resolved.status },
    );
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
    const { accounts, errors } = await readAccessAccounts(client);
    const expected = await expectedAccounts(auth.session.tenantId);

    return json({
      router: { id: router.id, name: router.name, host: router.host },
      accounts,
      expected,
      reconciliation: reconcileAccounts(expected, accounts),
      errors,
    });
  } catch (err) {
    return json(
      {
        error:
          err instanceof RouterOsError
            ? err.message
            : `could not read the router: ${err instanceof Error ? err.message : String(err)}`,
        detail: err instanceof RouterOsError ? (err.detail ?? null) : null,
      },
      { status: 502 },
    );
  } finally {
    client.close();
  }
}

export async function POST(req: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const form = await req.formData();
  const action = String(form.get("action") ?? "");
  const nasDeviceId = String(form.get("nasDeviceId") ?? "");
  const name = String(form.get("name") ?? "").trim();

  if (!nasDeviceId) {
    return json({ error: "which router?" }, { status: 400 });
  }

  const resolved = await resolveRouter(auth.session.tenantId, nasDeviceId);
  if (!resolved.ok) {
    return json(
      { error: resolved.error, detail: resolved.detail },
      { status: resolved.status },
    );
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

    switch (action) {
      case "create-hotspot": {
        const password = String(form.get("password") ?? "");
        if (!name || !password) {
          return json(
            { error: "a hotspot account needs a name and a password" },
            { status: 400 },
          );
        }
        const profile = String(form.get("profile") ?? "") || undefined;
        const limitUp = String(form.get("limitUp") ?? "") || undefined;
        const limitDown = String(form.get("limitDown") ?? "") || undefined;

        const created = await client.addHotspotUser({
          name,
          password,
          profile,
          limitUp,
          limitDown,
        });
        return json({ ok: true, action, created });
      }

      case "create-pppoe": {
        const password = String(form.get("password") ?? "");
        if (!name || !password) {
          return json(
            { error: "a PPPoE account needs a name and a password" },
            { status: 400 },
          );
        }
        const profile = String(form.get("profile") ?? "") || undefined;
        const remoteAddress = String(form.get("remoteAddress") ?? "") || undefined;

        const created = await client.addPppSecret({
          name,
          password,
          profile,
          remoteAddress,
        });
        return json({ ok: true, action, created });
      }

      case "remove": {
        const kind = String(form.get("kind") ?? "");
        if (!name) {
          return json({ error: "which account?" }, { status: 400 });
        }
        if (kind === "pppoe") {
          await client.removePppSecret(name);
        } else {
          await client.removeHotspotUser(name);
        }
        return json({ ok: true, action, name, kind });
      }

      case "set-disabled": {
        const kind = String(form.get("kind") ?? "");
        const disabled = String(form.get("disabled") ?? "yes") === "yes";
        if (!name) {
          return json({ error: "which account?" }, { status: 400 });
        }

        const path =
          kind === "pppoe" ? "/ppp/secret" : "/ip/hotspot/user";
        const rows = await client.command([`${path}/print`]);
        const row = rows.find((r) => r["name"] === name);
        if (!row?.[".id"]) {
          return json(
            { error: `no ${kind === "pppoe" ? "PPPoE secret" : "hotspot user"} named ${name}` },
            { status: 404 },
          );
        }

        await client.command([
          `${path}/set`,
          `=.id=${row[".id"]}`,
          `=disabled=${disabled ? "yes" : "no"}`,
        ]);
        return json({ ok: true, action, name, kind, disabled });
      }

      default:
        return json({ error: "that is not something this does" }, { status: 400 });
    }
  } catch (err) {
    return json(
      {
        error:
          err instanceof RouterOsError
            ? err.message
            : `the router refused: ${err instanceof Error ? err.message : String(err)}`,
        detail: err instanceof RouterOsError ? (err.detail ?? null) : null,
      },
      { status: 502 },
    );
  } finally {
    client.close();
  }
}
