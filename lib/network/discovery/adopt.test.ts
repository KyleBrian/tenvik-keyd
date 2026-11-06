/**
 * Tests for the adoption workflow.
 *
 * THE THREE THINGS THAT MATTER HERE
 *
 *   1. ADOPTING A ROUTER TWICE MUST NOT PRODUCE TWO ROUTERS. A router is
 *      matched on its MAC address first, because that is the identifier
 *      that survives a re-addressing. Getting this wrong leaves the
 *      operator with two records of one box and no way to tell which one
 *      the platform is using.
 *
 *   2. THE PASSWORD MUST NEVER COME BACK OUT. It is encrypted on the way
 *      in and the response says a password was stored, not what it was.
 *
 *   3. THE ROUTER'S CONFIGURATION MUST NOT BE CHANGED UNLESS IT IS ASKED
 *      FOR. Writing the RADIUS settings changes how every subscriber on
 *      that router authenticates. It is off unless the request says so.
 *
 * The database and the RouterOS client are mocked. The encryption is
 * real, because the interesting question is not "was a value passed
 * through encryptSecret" but "what exactly landed in the column".
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { adoptDevice } from "./adopt";
import { withTenant, type TenantClient } from "@/lib/db";
import { audit } from "@/lib/audit";
import { decryptSecret, secretContext } from "@/lib/crypto";

vi.mock("@/lib/db", () => ({ withTenant: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn().mockResolvedValue(undefined),
  auditContext: vi.fn().mockReturnValue({
    tenantId: "tenant-1",
    actorStaffId: null,
    actorRole: "admin",
    actorEmail: null,
    ip: null,
    userAgent: null,
    requestId: null,
  }),
}));

/**
 * The RouterOS client, by hand.
 *
 * It answers with the rows a MikroTik would send for the reads the
 * adoption makes, and it records every write so a test can assert that
 * the router's configuration was — or was not — changed.
 */
const routerState = {
  writes: [] as string[][],
  configureCalls: [] as Array<{ serverIp: string; secret: string; coaPort: number }>,
  loginError: null as Error | null,
  facts: {
    "board-name": "CCR2004-1G-12S+2XS",
    version: "7.14.3",
    uptime: "3w2d1h",
  } as Record<string, string>,
  interfaceMac: "D4:CA:6D:11:22:33",
  serialNumber: "H20231012ABC",
  identity: "Westlands Core",
};

vi.mock("@/lib/network/routeros", () => ({
  RouterOsClient: class {
    constructor(private readonly opts: { host: string; port?: number }) {}
    async login(): Promise<void> {
      if (routerState.loginError) throw routerState.loginError;
    }
    async command(words: string[]): Promise<Array<Record<string, string>>> {
      routerState.writes.push(words);

      if (words[0] === "/system/resource/print") {
        return [routerState.facts];
      }
      if (words[0] === "/system/identity/print") {
        return [{ name: routerState.identity }];
      }
      if (words[0] === "/system/routerboard/print") {
        return [{ "serial-number": routerState.serialNumber }];
      }
      if (words[0] === "/ip/address/print") {
        return [{ address: "10.0.0.1", interface: "ether1", network: "10.0.0.0/24" }];
      }
      if (words[0] === "/interface/print") {
        return [
          { name: "ether1", type: "ether", running: "true", "mac-address": routerState.interfaceMac },
        ];
      }
      return [];
    }
    async configureRadius(options: {
      serverIp: string;
      secret: string;
      coaPort: number;
    }): Promise<Array<{ step: string; action: string }>> {
      routerState.configureCalls.push(options);
      return [{ step: "radius client", action: "set" }];
    }
    close(): void {}
  },
}));

/** A 32-byte hex key. */
const HEX_KEY =
  "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0";
const TENANT_ID = "tenant-1";

/** A discovered device as it comes back from the database. */
function discoveredRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "discovered-1",
    tenantId: TENANT_ID,
    siteId: "site-1",
    identityKey: "mac:D4:CA:6D:11:22:33",
    ipAddress: "10.0.0.1",
    macAddress: "D4:CA:6D:11:22:33",
    hostname: "Westlands Core",
    manufacturer: "MikroTik",
    model: null,
    osVersion: null,
    serialNumber: null,
    deviceType: "router",
    vendor: "MikroTik",
    discoverySource: "mndp",
    discoverySources: ["mndp"],
    apiPort: 8728,
    apiProtocol: "api",
    webPort: 443,
    sshPort: null,
    openPorts: [8728, 443],
    capabilities: ["api", "web"],
    credentialUsername: null,
    credentialPassword: null,
    snmpCommunity: null,
    status: "discovered",
    statusReason: null,
    adoptedNasDeviceId: null,
    adoptedAt: null,
    firstSeenAt: new Date("2026-01-01T00:00:00Z"),
    lastSeenAt: new Date("2026-01-01T00:00:00Z"),
    lastProbedAt: null,
    metadata: {},
    ...overrides,
  };
}

/**
 * The transaction client, by hand.
 *
 * Only the methods the adoption calls exist here. If the workflow starts
 * using another one, the test fails loudly rather than quietly receiving
 * undefined.
 */
function fakeTx(options: { existingRouter?: Record<string, unknown> | null } = {}) {
  const created: Array<Record<string, unknown>> = [];
  // The router record and the discovery record are updated separately —
  // they are different tables with different jobs.
  const nasUpdates: Array<{ id: string; data: Record<string, unknown> }> = [];
  const discoveryUpdates: Array<{
    id: string;
    data: Record<string, unknown>;
  }> = [];

  const tx = {
    discoveredDevice: {
      findFirst: vi.fn().mockResolvedValue(discoveredRow()),
      update: vi.fn().mockImplementation(async ({ where, data }: never) => {
        discoveryUpdates.push({
          id: (where as { id: string }).id,
          data: data as Record<string, unknown>,
        });
        return discoveredRow({ ...(data as object) });
      }),
    },
    nasDevice: {
      findFirst: vi.fn().mockImplementation(async (args: { where: Record<string, unknown> }) => {
        // The MAC match is the one that matters, and it is the first
        // lookup the workflow makes.
        if (args.where.macAddress) return options.existingRouter ?? null;
        return null;
      }),
      create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return {
          id: "nas-new",
          name: data.name,
          nasName: data.nasName,
          ipAddress: data.ipAddress,
          siteId: data.siteId ?? null,
        };
      }),
      update: vi.fn().mockImplementation(async ({ where, data }: never) => {
        nasUpdates.push({
          id: (where as { id: string }).id,
          data: data as Record<string, unknown>,
        });
        return { id: (where as { id: string }).id };
      }),
    },
    tenant: {
      findUnique: vi.fn().mockResolvedValue({ radiusServerIp: "10.0.0.50" }),
    },
    site: {
      findFirst: vi.fn().mockResolvedValue({ id: "site-1", name: "Westlands" }),
    },
  };

  return { tx, created, nasUpdates, discoveryUpdates };
}

type Fake = ReturnType<typeof fakeTx>;

let fake: Fake;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.APP_ENCRYPTION_KEY = HEX_KEY;
  delete process.env.ROUTEROS_USER;
  delete process.env.ROUTEROS_PASSWORD;

  routerState.writes = [];
  routerState.configureCalls = [];
  routerState.loginError = null;

  fake = fakeTx();
  vi.mocked(withTenant).mockImplementation(
    async (_tenantId, fn) => fn(fake.tx as unknown as TenantClient),
  );
});

describe("adopting a device", () => {
  it("registers the router and encrypts the password", async () => {
    const result = await adoptDevice({
      tenantId: TENANT_ID,
      deviceId: "discovered-1",
      username: "admin",
      password: "router-pass",
    });

    expect(result.ok).toBe(true);
    expect(result.outcome).toBe("created");
    expect(fake.created).toHaveLength(1);

    const stored = fake.created[0]!.routerPassword as string;
    expect(stored.startsWith("enc:v1:")).toBe(true);
    expect(stored).not.toContain("router-pass");

    // And the platform can still read it back: the ciphertext is bound to
    // this tenant and this column.
    expect(
      decryptSecret(stored, {
        context: secretContext(TENANT_ID, "router_password"),
      }),
    ).toBe("router-pass");
  });

  it("writes what it learned about the hardware onto the router record", async () => {
    await adoptDevice({
      tenantId: TENANT_ID,
      deviceId: "discovered-1",
      username: "admin",
      password: "router-pass",
    });

    const created = fake.created[0]!;
    expect(created.model).toBe("CCR2004-1G-12S+2XS");
    expect(created.osVersion).toBe("7.14.3");
    expect(created.serialNumber).toBe("H20231012ABC");
    expect(created.routerIdentity).toBe("Westlands Core");
    expect(created.macAddress).toBe("D4:CA:6D:11:22:33");
  });

  it("attaches the router to the site the device was found at", async () => {
    await adoptDevice({
      tenantId: TENANT_ID,
      deviceId: "discovered-1",
      username: "admin",
      password: "router-pass",
    });

    expect(fake.created[0]!.siteId).toBe("site-1");
  });

  it("does not change the router's configuration unless it is asked to", async () => {
    const result = await adoptDevice({
      tenantId: TENANT_ID,
      deviceId: "discovered-1",
      username: "admin",
      password: "router-pass",
    });

    expect(result.ok).toBe(true);
    expect(result.radiusApplied).toBe(false);
    expect(routerState.configureCalls).toHaveLength(0);
    expect(result.radiusReason).toContain("left alone");
  });

  it("writes the RADIUS configuration when it is asked for", async () => {
    const result = await adoptDevice({
      tenantId: TENANT_ID,
      deviceId: "discovered-1",
      username: "admin",
      password: "router-pass",
      applyRadius: true,
    });

    expect(result.radiusApplied).toBe(true);
    expect(routerState.configureCalls).toHaveLength(1);
    expect(routerState.configureCalls[0]!.serverIp).toBe("10.0.0.50");
  });

  it("updates the existing router instead of registering a second one", async () => {
    // The same hardware, already managed. The MAC address is what says
    // so.
    fake = fakeTx({
      existingRouter: {
        id: "nas-existing",
        name: "Old name",
        nasName: "10.0.0.1",
        ipAddress: "10.0.0.1",
        siteId: "site-1",
      },
    });
    vi.mocked(withTenant).mockImplementation(
      async (_tenantId, fn) => fn(fake.tx as unknown as TenantClient),
    );

    const result = await adoptDevice({
      tenantId: TENANT_ID,
      deviceId: "discovered-1",
      username: "admin",
      password: "router-pass",
    });

    expect(result.ok).toBe(true);
    expect(result.outcome).toBe("updated");
    expect(result.matchedBy).toBe("the MAC address");

    // No second row. This is the whole point.
    expect(fake.created).toHaveLength(0);

    // And the record that was updated is the one that already existed.
    const saves = fake.nasUpdates.filter((u) => u.id === "nas-existing");
    expect(saves.length).toBeGreaterThan(0);
    expect(fake.nasUpdates.every((u) => u.id === "nas-existing")).toBe(true);
  });

  it("clears the offered credential from the discovery record", async () => {
    await adoptDevice({
      tenantId: TENANT_ID,
      deviceId: "discovered-1",
      username: "admin",
      password: "router-pass",
    });

    const discoveryUpdate = fake.discoveryUpdates.find(
      (u) => u.id === "discovered-1",
    );
    expect(discoveryUpdate).toBeDefined();
    expect(discoveryUpdate!.data.credentialPassword).toBeNull();
    expect(discoveryUpdate!.data.status).toBe("adopted");
  });

  it("reports an authentication failure as an authentication failure", async () => {
    routerState.loginError = new Error("RouterOS login failed: invalid credentials");

    const result = await adoptDevice({
      tenantId: TENANT_ID,
      deviceId: "discovered-1",
      username: "admin",
      password: "wrong",
    });

    expect(result.ok).toBe(false);
    expect(result.error).toBe("authentication failed");
    expect(result.detail).toContain("refused the login");
    expect(fake.created).toHaveLength(0);
  });

  it("reports an unreachable router as unreachable", async () => {
    routerState.loginError = new Error("Cannot reach RouterOS at 10.0.0.1");

    const result = await adoptDevice({
      tenantId: TENANT_ID,
      deviceId: "discovered-1",
      username: "admin",
      password: "router-pass",
    });

    expect(result.ok).toBe(false);
    expect(result.error).toBe("unreachable");
    expect(result.detail).toContain("could not be reached");
  });

  it("refuses to adopt a device that has already been adopted", async () => {
    fake.tx.discoveredDevice.findFirst.mockResolvedValue(
      discoveredRow({ adoptedNasDeviceId: "nas-existing" }) as never,
    );

    const result = await adoptDevice({
      tenantId: TENANT_ID,
      deviceId: "discovered-1",
      username: "admin",
      password: "router-pass",
    });

    expect(result.ok).toBe(false);
    expect(result.detail).toContain("already been adopted");
  });

  it("never echoes the password back", async () => {
    const result = await adoptDevice({
      tenantId: TENANT_ID,
      deviceId: "discovered-1",
      username: "admin",
      password: "super-secret-value",
    });

    expect(JSON.stringify(result)).not.toContain("super-secret-value");
  });

  it("leaves two entries in the audit trail, not one", async () => {
    // Two different things happened, and they are two different facts.
    //
    // "router.registered" says the router record changed. "router.adopted"
    // says WHY it changed: a device that had been found on the network was
    // taken into management, and this is the link between the two — which
    // discovered device became which router, and whether the technician
    // asked for the RADIUS settings to be written.
    //
    // Without the second one, the question "when did we take that switch
    // into management, and was the RADIUS change deliberate?" cannot be
    // answered from the trail.
    const recorded = vi.mocked(audit);
    recorded.mockClear();

    await adoptDevice({
      tenantId: TENANT_ID,
      deviceId: "discovered-1",
      name: "Branch Core",
      username: "admin",
      password: "router-pass",
      applyRadius: false,
      audit: {
        tenantId: TENANT_ID,
        actorStaffId: null,
        actorRole: "admin",
        actorEmail: null,
        ip: null,
        userAgent: null,
        requestId: null,
      },
    });

    const actions = recorded.mock.calls.map((call) => call[1]);
    expect(actions).toContain("router.registered");
    expect(actions).toContain("router.adopted");

    // The adoption entry points at the discovered device, and says what
    // happened to the RADIUS settings.
    const adopted = recorded.mock.calls.find((call) => call[1] === "router.adopted");
    expect(adopted?.[2]).toBe("discovered_device");
    expect(adopted?.[3]).toBe("discovered-1");
    expect(
      (adopted?.[4] as { after?: { radiusApplied?: boolean } })?.after
        ?.radiusApplied,
    ).toBe(false);
  });
});
