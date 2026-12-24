/**
 * Adopting a device.
 *
 * WHAT ADOPTION IS
 *
 * Turning a thing the platform found into a thing the platform manages.
 *
 * That is one act with five parts:
 *
 *   1. PROVE IT IS WHAT IT CLAIMS. The platform logs in over the RouterOS
 *      API and reads the router's own account of itself — the board, the
 *      version, the serial number, the identity, its own MAC address.
 *
 *   2. FIND OUT WHETHER IT IS ALREADY MANAGED. A router that has been
 *      adopted before is UPDATED, not registered again. The match is made
 *      on the MAC address first, because that is the one identifier that
 *      does not change when a router is re-addressed.
 *
 *   3. SAVE IT, with the credentials encrypted and the site attached.
 *
 *   4. MOVE THE INFORMATION THE PLATFORM LEARNED onto the router record,
 *      so the console shows what the hardware says rather than what
 *      somebody typed.
 *
 *   5. ASK BEFORE CHANGING ANYTHING ON THE ROUTER.
 *
 * ON POINT FIVE
 *
 * Writing the RADIUS settings into a router changes how every
 * subscriber on it authenticates. It is the right thing to do and it is
 * not something to do behind somebody's back.
 *
 * So it is OFF unless the operator asks for it, explicitly, by name. The
 * adoption still happens; the router is still registered, still monitored
 * and still synchronised. What does not happen, without being asked for,
 * is the platform reconfiguring a live device.
 *
 * WHAT ADOPTION NEVER DOES
 *
 * It never stores a password in the clear, and it never returns one. The
 * credential offered at discovery time is moved onto the router record
 * and cleared from the discovery table in the same act, so a password
 * lives in exactly one place.
 */

import { randomBytes } from "node:crypto";
import { withTenant } from "@/lib/db";
import { encryptSecret, decryptSecret, secretContext } from "@/lib/crypto";
import { audit, type AuditContext } from "@/lib/audit";
import { RouterOsClient } from "../routeros";
import { directRouterAccessFailure } from "../router-target";
import { radiusServicesForNas } from "@/lib/network/radius-services";
import { nasTargetsFrom } from "../nas";
import { normaliseIp, normaliseMac } from "./identity";

/** The credential a technician offered for a device. */
export interface AdoptionCredential {
  username: string | null;
  password: string | null;
}

export interface AdoptionRequest {
  tenantId: string;
  deviceId: string;
  /** The site to attach the router to. */
  siteId?: string | null;
  /** A name for the router. Defaults to what the router calls itself. */
  name?: string | null;
  /** The RouterOS login. */
  username?: string | null;
  /** The RouterOS password. */
  password?: string | null;
  /** The RADIUS server to point the router at. */
  radiusServerIp?: string | null;
  /**
   * Write the RADIUS configuration into the router.
   *
   * Off unless it is asked for. See the note at the top of this file.
   */
  applyRadius?: boolean;
  /** The audit context, so the adoption is recorded against the operator. */
  audit?: AuditContext | null;
}

/** What the platform learned about the router by logging in. */
export interface RouterFacts {
  model: string | null;
  osVersion: string | null;
  serialNumber: string | null;
  identity: string | null;
  macAddress: string | null;
  ipAddress: string | null;
  apiPort: number;
  uptime: string | null;
}

export interface AdoptionResult {
  ok: boolean;
  /** "created" when the router is new, "updated" when it was already managed. */
  outcome: "created" | "updated" | null;
  device: {
    id: string;
    name: string;
    nasName: string;
    ipAddress: string | null;
    siteId: string | null;
  } | null;
  facts: RouterFacts | null;
  /** Whether the RADIUS configuration was written into the router. */
  radiusApplied: boolean;
  /** Why it was not, when it was not. */
  radiusReason: string | null;
  /** How the device was matched to an existing router. */
  matchedBy: string | null;
  error: string | null;
  /** A sentence the operator can act on. */
  detail: string;
  timings: Record<string, number>;
}

/**
 * Read a router's account of itself.
 *
 * Every one of these reads is optional. A router that does not have a
 * licence print, or a RouterBOARD that is really a CHR router in a
 * container, answers one of these with an error — and that error must
 * not fail the adoption. A router with no serial number is still a
 * router.
 */
export async function readRouterFacts(
  client: RouterOsClient,
  fallbackIp: string | null,
): Promise<RouterFacts> {
  const resource = await client.command(["/system/resource/print"]);
  const res = resource[0] ?? {};

  let identity: string | null = null;
  try {
    const rows = await client.command(["/system/identity/print"]);
    identity = rows[0]?.["name"] ?? null;
  } catch {
    identity = null;
  }

  let serialNumber: string | null = null;
  for (const path of [
    "/system/routerboard/print",
    "/system/license/print",
  ]) {
    try {
      const rows = await client.command([path]);
      const value = rows[0]?.["serial-number"] ?? null;
      if (value) {
        serialNumber = value;
        break;
      }
    } catch {
      // This router does not have that kind of serial number.
    }
  }

  // The router's own MAC address is the MAC of the interface that holds
  // the address the platform is talking to it on.
  let macAddress: string | null = null;
  let ipAddress: string | null = fallbackIp;

  try {
    const addresses = await client.command(["/ip/address/print"]);
    const wanted = fallbackIp
      ? addresses.find((row) => normaliseIp(row["address"]) === fallbackIp)
      : undefined;
    const interfaceName = wanted?.["interface"] ?? null;

    const interfaces = await client.command(["/interface/print"]);
    const chosen =
      (interfaceName
        ? interfaces.find((row) => row["name"] === interfaceName)
        : undefined) ?? interfaces.find((row) => row["running"] !== "false");

    macAddress = normaliseMac(chosen?.["mac-address"] ?? null);

    if (!ipAddress) {
      ipAddress = normaliseIp(chosen?.["address"] ?? null);
    }
  } catch {
    // The interface list is a bonus. A router that will not list its
    // interfaces is still adoptable.
  }

  return {
    model: res["board-name"] ?? res["model"] ?? null,
    osVersion: res["version"] ?? null,
    serialNumber,
    identity,
    macAddress,
    ipAddress,
    apiPort: 8728,
    uptime: res["uptime"] ?? null,
  };
}

/**
 * Find the managed router this device already is.
 *
 * The MAC address is the strongest signal and is checked first. The
 * address is next, and the router's registered name last.
 *
 * Returning the reason it matched matters: an operator who adopts a
 * router and is told "updated the router at 10.0.0.1" needs to know it
 * was the MAC that matched, because that is the difference between
 * "this is the router I thought it was" and "this is a different router
 * that happens to have the same address".
 */
async function findManagedRouter(
  tenantId: string,
  facts: RouterFacts,
  device: { macAddress: string | null; ipAddress: string | null },
): Promise<{ id: string; matchedBy: string } | null> {
  const mac = facts.macAddress ?? device.macAddress;
  const ip = facts.ipAddress ?? device.ipAddress;

  return withTenant(tenantId, async (tx) => {
    if (mac) {
      const byMac = await tx.nasDevice.findFirst({
        where: { tenantId, macAddress: mac },
        select: { id: true },
      });
      if (byMac) return { id: byMac.id, matchedBy: "the MAC address" };
    }

    if (ip) {
      const byIp = await tx.nasDevice.findFirst({
        where: { tenantId, ipAddress: ip },
        select: { id: true },
      });
      if (byIp) return { id: byIp.id, matchedBy: "the IP address" };
    }

    if (ip) {
      const byName = await tx.nasDevice.findFirst({
        where: { tenantId, nasName: ip },
        select: { id: true },
      });
      if (byName) return { id: byName.id, matchedBy: "the registered address" };
    }

    return null;
  });
}

/**
 * Adopt a discovered device.
 *
 * It never throws for a network reason. A failed adoption returns a
 * result that says what went wrong, because an adoption that throws is an
 * adoption that loses the message the technician needs.
 */
export async function adoptDevice(
  request: AdoptionRequest,
): Promise<AdoptionResult> {
  const startedAt = Date.now();
  const timings: Record<string, number> = {};
  const { tenantId } = request;

  const device = await withTenant(tenantId, (tx) =>
    tx.discoveredDevice.findFirst({
      where: { id: request.deviceId, tenantId },
    }),
  );

  if (!device) {
    return {
      ok: false,
      outcome: null,
      device: null,
      facts: null,
      radiusApplied: false,
      radiusReason: null,
      matchedBy: null,
      error: "that device is not in the discovery list",
      detail: "that device is not in the discovery list — run a discovery first",
      timings,
    };
  }

  if (device.adoptedNasDeviceId) {
    return {
      ok: false,
      outcome: null,
      device: null,
      facts: null,
      radiusApplied: false,
      radiusReason: null,
      matchedBy: null,
      error: "that device has already been adopted",
      detail: "that device has already been adopted — open the router instead",
      timings,
    };
  }

  // ---------------------------------------------------------------------
  // The credential.
  //
  // The one the technician typed wins. Otherwise the one offered at
  // discovery time is used, decrypted. Otherwise the deployment's
  // environment credentials are used, because a router registered before
  // the platform stored per-device credentials still has to be adoptable.
  // ---------------------------------------------------------------------
  let username = request.username?.trim() || null;
  // A blank password is a real password on a freshly reset router. Keep
  // an explicitly-provided empty string; only fall back when none was
  // provided (null).
  let password = request.password ?? null;

  if (!username && device.credentialUsername) {
    username = device.credentialUsername;
  }

  if (password === null && device.credentialPassword) {
    try {
      password = decryptSecret(device.credentialPassword, {
        context: secretContext(tenantId, "router_password"),
      });
    } catch (err) {
      return {
        ok: false,
        outcome: null,
        device: null,
        facts: null,
        radiusApplied: false,
        radiusReason: null,
        matchedBy: null,
        error: "the stored credential could not be read",
        detail: `the credential offered for this device could not be decrypted: ${
          err instanceof Error ? err.message : String(err)
        } — type the password again`,
        timings,
      };
    }
  }

  if (!username) username = process.env.ROUTEROS_USER ?? "admin";
  // Only fall back to the environment when no password was provided at
  // all. An explicitly blank password (a freshly reset router) is kept.
  if (password === null) password = process.env.ROUTEROS_PASSWORD ?? null;

  if (password === null) {
    return {
      ok: false,
      outcome: null,
      device: null,
      facts: null,
      radiusApplied: false,
      radiusReason: null,
      matchedBy: null,
      error: "no RouterOS password",
      detail:
        "the RouterOS password is needed to adopt this device — type it, or set ROUTEROS_USER and ROUTEROS_PASSWORD",
      timings,
    };
  }

  // ---------------------------------------------------------------------
  // Prove it is what it claims.
  // ---------------------------------------------------------------------
  const host = device.ipAddress;
  if (!host) {
    return {
      ok: false,
      outcome: null,
      device: null,
      facts: null,
      radiusApplied: false,
      radiusReason: null,
      matchedBy: null,
      error: "no address",
      detail:
        "this device has no IP address, so the platform cannot log in to it — probe it first",
      timings,
    };
  }

  const existingRouterMatch = [
    { ipAddress: host },
    { nasName: host },
    ...(device.macAddress ? [{ macAddress: device.macAddress }] : []),
  ];
  const existingRouter = await withTenant(tenantId, (tx) =>
    tx.nasDevice.findFirst({
      where: { tenantId, OR: existingRouterMatch },
      select: { id: true },
    }),
  );
  if (existingRouter) {
    const connectorBlock = await directRouterAccessFailure(tenantId, existingRouter.id);
    if (connectorBlock) {
      return {
        ok: false,
        outcome: null,
        device: null,
        facts: null,
        radiusApplied: false,
        radiusReason: null,
        matchedBy: null,
        error: connectorBlock.error,
        detail: connectorBlock.detail ?? connectorBlock.error,
        timings,
      };
    }
  }

  const apiPort = device.apiPort ?? 8728;

  const client = new RouterOsClient({
    host,
    port: apiPort,
    username,
    password,
    timeoutMs: 8000,
  });

  let facts: RouterFacts;
  try {
    const readStart = Date.now();
    await client.login();
    facts = await readRouterFacts(client, host);
    timings.read = Date.now() - readStart;
  } catch (err) {
    client.close();
    const message = err instanceof Error ? err.message : String(err);
    const authFailure =
      /invalid credentials|not logged in|cannot log in/i.test(message);

    return {
      ok: false,
      outcome: null,
      device: null,
      facts: null,
      radiusApplied: false,
      radiusReason: null,
      matchedBy: null,
      error: authFailure ? "authentication failed" : "unreachable",
      detail: authFailure
        ? `the router at ${host} refused the login — check the RouterOS username and password (${message})`
        : `the router at ${host} could not be reached (${message})`,
      timings,
    };
  }

  // ---------------------------------------------------------------------
  // Find out whether it is already managed.
  // ---------------------------------------------------------------------
  const matchStart = Date.now();
  const existing = await findManagedRouter(tenantId, facts, {
    macAddress: device.macAddress,
    ipAddress: device.ipAddress,
  });
  timings.match = Date.now() - matchStart;

  // ---------------------------------------------------------------------
  // The site.
  //
  // The site the operator chose wins. The site the device was discovered
  // from comes next — a device seen in the neighbour table of a router at
  // Westlands is at Westlands, and that is the whole point of finding it
  // through that router.
  // ---------------------------------------------------------------------
  let siteId = request.siteId ?? device.siteId ?? null;

  if (!siteId && existing) {
    const previous = await withTenant(tenantId, (tx) =>
      tx.nasDevice.findFirst({
        where: { id: existing.id, tenantId },
        select: { siteId: true },
      }),
    );
    siteId = previous?.siteId ?? null;
  }

  // ---------------------------------------------------------------------
  // Save it.
  // ---------------------------------------------------------------------
  const saveStart = Date.now();

  const tenant = await withTenant(tenantId, (tx) =>
    tx.tenant.findUnique({
      where: { id: tenantId },
      select: { radiusServerIp: true },
    }),
  );

  const radiusServerIp =
    request.radiusServerIp?.trim() || tenant?.radiusServerIp || null;

  // The shared secret is generated when nobody supplies one, for the same
  // reason the connect route generates one: making the operator invent a
  // matching pair by hand is a way of making onboarding take longer than
  // it needs to.
  const generatedSecret = request.applyRadius
    ? randomSecret()
    : null;

  const encryptedPassword = encryptSecret(password, {
    context: secretContext(tenantId, "router_password"),
  });

  const routerName =
    request.name?.trim() ||
    facts.identity?.trim() ||
    facts.model?.trim() ||
    host;

  const saved = await withTenant(tenantId, async (tx) => {
    const data = {
      name: routerName,
      ipAddress: facts.ipAddress ?? host,
      apiPort,
      routerUsername: username,
      routerPassword: encryptedPassword,
      macAddress: facts.macAddress ?? device.macAddress,
      model: facts.model,
      osVersion: facts.osVersion,
      serialNumber: facts.serialNumber,
      routerIdentity: facts.identity,
      lastSyncedAt: new Date(),
      discoverySource: device.discoverySource,
      vendor: "mikrotik",
      ...(siteId ? { siteId } : {}),
      ...(generatedSecret
        ? {
            radiusSecret: encryptSecret(generatedSecret, {
              context: secretContext(tenantId, "radius_secret"),
            }),
          }
        : {}),
      ...(radiusServerIp ? { radiusServerIp } : {}),
    };

    if (existing) {
      return tx.nasDevice.update({
        where: { id: existing.id },
        data,
        select: { id: true, name: true, nasName: true, ipAddress: true, siteId: true },
      });
    }

    return tx.nasDevice.create({
      data: {
        tenantId,
        nasName: facts.ipAddress ?? host,
        shortName: null,
        wiringStatus: "unknown",
        ...data,
      },
      select: { id: true, name: true, nasName: true, ipAddress: true, siteId: true },
    });
  });

  timings.save = Date.now() - saveStart;

  // ---------------------------------------------------------------------
  // The RADIUS configuration — ONLY when it was asked for.
  // ---------------------------------------------------------------------
  let radiusApplied = false;
  let radiusReason: string | null = null;
  let radiusFailure: string | null = null;

  if (!request.applyRadius) {
    radiusReason =
      "the router was registered but its RADIUS settings were left alone — ask for them to be written when you want the change";
  } else if (!radiusServerIp) {
    radiusReason =
      "no RADIUS server is set for this operator yet, so there was nothing to point the router at";
  } else {
    const target = nasTargetsFrom(
      [
        {
          id: saved.id,
          name: saved.name,
          nasName: saved.nasName,
          radiusSecret:
            generatedSecret === null
              ? null
              : encryptSecret(generatedSecret, {
                  context: secretContext(tenantId, "radius_secret"),
                }),
          routerUsername: username,
          routerPassword: encryptedPassword,
          ipAddress: saved.ipAddress,
          coaPort: 3799,
          apiPort,
          vendor: "mikrotik",
        },
      ],
      tenantId,
    )[0]!;

    try {
      const applyStart = Date.now();
      const services = await radiusServicesForNas(tenantId, saved.id);
      await client.configureRadius({
        serverIp: radiusServerIp,
        secret: target.secret,
        coaPort: 3799,
        services,
      });
      timings.apply = Date.now() - applyStart;
      radiusApplied = true;
    } catch (err) {
      radiusFailure = err instanceof Error ? err.message : String(err);
      radiusReason = `the router was registered, but its RADIUS settings could not be written: ${radiusFailure}`;
    }
  }

  // The wiring status reflects what was actually done, not what was
  // intended.
  await withTenant(tenantId, (tx) =>
    tx.nasDevice.update({
      where: { id: saved.id },
      data: {
        wiringStatus: request.applyRadius
          ? radiusApplied
            ? "wired"
            : "broken"
          : "unknown",
        lastVerifiedAt: request.applyRadius ? new Date() : null,
        healthStatus: "unknown",
      },
    }),
  );

  // The discovery record is closed out and the credential is cleared: the
  // password now lives in exactly one place, on the router record.
  await withTenant(tenantId, (tx) =>
    tx.discoveredDevice.update({
      where: { id: device.id },
      data: {
        status: "adopted",
        statusReason: existing ? "updated" : "adopted",
        adoptedNasDeviceId: saved.id,
        adoptedAt: new Date(),
        credentialPassword: null,
        credentialUsername: null,
        lastProbedAt: new Date(),
        macAddress: facts.macAddress ?? device.macAddress,
        model: facts.model ?? device.model,
        osVersion: facts.osVersion ?? device.osVersion,
        serialNumber: facts.serialNumber ?? device.serialNumber,
      },
    }),
  );

  client.close();
  timings.total = Date.now() - startedAt;

  if (request.audit) {
    await audit(
      request.audit,
      existing ? "router.updated" : "router.registered",
      "nas_device",
      saved.id,
      {
        after: {
          host,
          matchedBy: existing?.matchedBy ?? null,
          model: facts.model,
          version: facts.osVersion,
          macAddress: facts.macAddress,
          siteId: saved.siteId,
          radiusApplied,
          identity: facts.identity,
        },
      },
    );

    // A second entry, because two different things happened.
    //
    // `router.registered` says the record changed. `router.adopted` says
    // WHY it changed: a device that had been found on the network was
    // taken into management, and this is the link between the two — which
    // discovered device became which router, and whether the technician
    // asked for the RADIUS settings to be written.
    //
    // Without it, the question "when did we take that switch into
    // management, and was the RADIUS change deliberate?" cannot be
    // answered from the audit trail.
    await audit(request.audit, "router.adopted", "discovered_device", device.id, {
      after: {
        nasDeviceId: saved.id,
        identityKey: device.identityKey,
        host,
        matchedBy: existing?.matchedBy ?? null,
        outcome: existing ? "updated" : "created",
        radiusApplied,
      },
    });
  }

  return {
    ok: true,
    outcome: existing ? "updated" : "created",
    device: {
      id: saved.id,
      name: saved.name,
      nasName: saved.nasName,
      ipAddress: saved.ipAddress,
      siteId: saved.siteId,
    },
    facts,
    radiusApplied,
    radiusReason: radiusFailure ? radiusReason : radiusReason,
    matchedBy: existing?.matchedBy ?? null,
    error: null,
    detail: existing
      ? "updated existing router"
      : `registered ${facts.model ?? "router"} at ${host}`,
    timings,
  };
}

/**
 * A random shared secret.
 *
 * Thirty-six hex characters: eighteen bytes of randomness, which is more
 * than enough for a secret that is only ever used between two machines
 * that already trust each other.
 *
 * The randomness comes from the operating system's crypto module and not
 * from Math.random, because this value guards the RADIUS link between
 * the platform and the router.
 */
export function randomSecret(): string {
  return randomBytes(18).toString("hex");
}
