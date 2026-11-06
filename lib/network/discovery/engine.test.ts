/**
 * Tests for the discovery engine's persistence.
 *
 * THE PROPERTY THAT MATTERS
 *
 * One device is one row.
 *
 * A MikroTik on the operator's network is seen by MNDP, by the DHCP
 * server, by the ARP table and by the sweep. The engine folds those into
 * one device before it writes anything down — that part is tested in
 * identity.test.ts — and this file tests what happens afterwards, when
 * the device is written to the database.
 *
 * The two ways a duplicate appears are:
 *
 *   1. THE IDENTITY KEY CHANGES. A device seen for the first time with
 *      only an address is keyed on that address; the same device seen
 *      later with a MAC address is keyed on the MAC. Two sightings, two
 *      keys — and one device.
 *
 *   2. THE DEVICE IS ALREADY A MANAGED ROUTER. It must be linked to that
 *      router and marked as adopted, not offered for adoption again.
 *
 * The database is mocked by hand. The transaction client only carries
 * the methods the engine calls, so a test fails loudly if the engine
 * starts using another one.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { persistDiscoveredDevices } from "./engine";
import { mergeObservations, type MergedDevice } from "./identity";
import { withTenant, type TenantClient } from "@/lib/db";

vi.mock("@/lib/db", () => ({ withTenant: vi.fn() }));

const TENANT_ID = "tenant-1";

/** A discovered device row as it comes back from the database. */
function deviceRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "discovered-1",
    tenantId: TENANT_ID,
    siteId: null,
    identityKey: "ip:10.0.0.5",
    ipAddress: "10.0.0.5",
    macAddress: null,
    hostname: null,
    manufacturer: null,
    model: null,
    osVersion: null,
    serialNumber: null,
    deviceType: "unknown",
    vendor: null,
    discoverySource: "scan",
    discoverySources: ["scan"],
    apiPort: 8728,
    apiProtocol: "api",
    webPort: null,
    sshPort: null,
    openPorts: [8728],
    capabilities: ["api"],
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
 * `rows` is the store. `findFirst` and `findUnique` read it; `create`
 * and `update` write to it. The behaviour is close enough to the real
 * thing for the deduplication to be exercised honestly.
 */
function fakeTx(
  options: {
    rows?: Array<Record<string, unknown>>;
    managedRouters?: Array<Record<string, unknown>>;
  } = {},
) {
  const rows = [...(options.rows ?? [])];
  const managedRouters = options.managedRouters ?? [];

  const matches = (
    row: Record<string, unknown>,
    where: Record<string, unknown>,
  ) =>
    Object.entries(where).every(([key, value]) => {
      if (key === "OR") return false;
      // A null in the where clause means "this column IS null", which is
      // how the engine finds an address-keyed row that has no MAC yet.
      if (value === null) return row[key] === null;
      return row[key] === value;
    });

  const tx = {
    rows,
    created: [] as Array<Record<string, unknown>>,
    updated: [] as Array<{ id: string; data: Record<string, unknown> }>,

    discoveredDevice: {
      findUnique: vi.fn(
        async ({ where }: { where: { tenantId_identityKey: { tenantId: string; identityKey: string } } }) => {
          const { tenantId, identityKey } = where.tenantId_identityKey;
          return (
            rows.find(
              (row) =>
                row.tenantId === tenantId && row.identityKey === identityKey,
            ) ?? null
          );
        },
      ),
      findFirst: vi.fn(
        async ({ where }: { where: Record<string, unknown> }) =>
          rows.find((row) => matches(row, where)) ?? null,
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = deviceRow({ ...data, id: `discovered-${rows.length + 1}` });
        rows.push(created);
        tx.created.push(data);
        return { id: created.id as string };
      }),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const row = rows.find((r) => r.id === where.id);
          if (row) Object.assign(row, data);
          tx.updated.push({ id: where.id, data });
          return { id: where.id };
        },
      ),
    },

    nasDevice: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        // The managed routers are matched on the MAC address first, and
        // then on the address — the same order the adoption uses.
        if (where.macAddress) {
          return (
            managedRouters.find((r) => r.macAddress === where.macAddress) ??
            null
          );
        }
        if (where.ipAddress) {
          return (
            managedRouters.find((r) => r.ipAddress === where.ipAddress) ?? null
          );
        }
        return null;
      }),
    },
  };

  return { tx, rows, created: tx.created, updated: tx.updated };
}

type Fake = ReturnType<typeof fakeTx>;

let fake: Fake;

beforeEach(() => {
  vi.clearAllMocks();
  fake = fakeTx();
  vi.mocked(withTenant).mockImplementation(
    async (_tenantId, fn) => fn(fake.tx as unknown as TenantClient),
  );
});

/** A merged device, as the merge would have produced it. */
function device(overrides: Partial<MergedDevice> = {}): MergedDevice {
  return {
    identityKey: "ip:10.0.0.5",
    ipAddress: "10.0.0.5",
    macAddress: null,
    hostname: null,
    manufacturer: null,
    model: null,
    osVersion: null,
    serialNumber: null,
    deviceType: "unknown",
    vendor: null,
    sources: ["scan"],
    apiPort: 8728,
    apiProtocol: "api",
    webPort: null,
    sshPort: null,
    openPorts: [8728],
    capabilities: ["api"],
    metadata: {},
    ...overrides,
  };
}

describe("writing a device down", () => {
  it("creates a row for a device it has never seen", async () => {
    const result = await persistDiscoveredDevices(TENANT_ID, [device()]);

    expect(result.newDevices).toBe(1);
    expect(result.updatedDevices).toBe(0);
    expect(fake.created).toHaveLength(1);
    expect(fake.created[0]!.identityKey).toBe("ip:10.0.0.5");
  });

  it("updates the row rather than creating a second one", async () => {
    fake = fakeTx({
      rows: [deviceRow({ identityKey: "ip:10.0.0.5" })],
    });
    vi.mocked(withTenant).mockImplementation(
      async (_tenantId, fn) => fn(fake.tx as unknown as TenantClient),
    );

    const result = await persistDiscoveredDevices(TENANT_ID, [device()]);

    expect(result.newDevices).toBe(0);
    expect(result.updatedDevices).toBe(1);
    expect(fake.created).toHaveLength(0);
    expect(fake.updated).toHaveLength(1);
  });

  it("does not create a second row when the identity key changes", async () => {
    // The first sighting had no MAC address, so it was keyed on the
    // address. The second one has the MAC address, so it is keyed on the
    // MAC. Same device.
    fake = fakeTx({
      rows: [
        deviceRow({
          identityKey: "ip:10.0.0.5",
          macAddress: null,
          ipAddress: "10.0.0.5",
        }),
      ],
    });
    vi.mocked(withTenant).mockImplementation(
      async (_tenantId, fn) => fn(fake.tx as unknown as TenantClient),
    );

    const result = await persistDiscoveredDevices(
      TENANT_ID,
      [
        device({
          identityKey: "mac:AA:BB:CC:DD:EE:FF",
          macAddress: "AA:BB:CC:DD:EE:FF",
          ipAddress: "10.0.0.5",
        }),
      ],
    );

    expect(fake.created).toHaveLength(0);
    expect(result.updatedDevices).toBe(1);
    expect(fake.rows).toHaveLength(1);
  });

  it("upgrades the identity key when the MAC address turns up", async () => {
    fake = fakeTx({
      rows: [
        deviceRow({
          identityKey: "ip:10.0.0.5",
          macAddress: null,
          ipAddress: "10.0.0.5",
        }),
      ],
    });
    vi.mocked(withTenant).mockImplementation(
      async (_tenantId, fn) => fn(fake.tx as unknown as TenantClient),
    );

    await persistDiscoveredDevices(
      TENANT_ID,
      [
        device({
          identityKey: "mac:AA:BB:CC:DD:EE:FF",
          macAddress: "AA:BB:CC:DD:EE:FF",
          ipAddress: "10.0.0.5",
        }),
      ],
    );

    expect(fake.rows[0]!.identityKey).toBe("mac:AA:BB:CC:DD:EE:FF");
    expect(fake.rows[0]!.macAddress).toBe("AA:BB:CC:DD:EE:FF");
  });

  it("links a device that is already a managed router", async () => {
    fake = fakeTx({
      managedRouters: [
        { id: "nas-1", macAddress: "AA:BB:CC:DD:EE:FF", ipAddress: "10.0.0.5" },
      ],
    });
    vi.mocked(withTenant).mockImplementation(
      async (_tenantId, fn) => fn(fake.tx as unknown as TenantClient),
    );

    await persistDiscoveredDevices(
      TENANT_ID,
      [
        device({
          identityKey: "mac:AA:BB:CC:DD:EE:FF",
          macAddress: "AA:BB:CC:DD:EE:FF",
        }),
      ],
    );

    expect(fake.created[0]!.adoptedNasDeviceId).toBe("nas-1");
    expect(fake.created[0]!.status).toBe("adopted");
  });

  it("attaches the site the device was found through", async () => {
    await persistDiscoveredDevices(TENANT_ID, [device()], {
      siteId: "site-1",
    });

    expect(fake.created[0]!.siteId).toBe("site-1");
  });

  it("never takes a site away from a device that already had one", async () => {
    fake = fakeTx({
      rows: [deviceRow({ identityKey: "ip:10.0.0.5", siteId: "site-original" })],
    });
    vi.mocked(withTenant).mockImplementation(
      async (_tenantId, fn) => fn(fake.tx as unknown as TenantClient),
    );

    await persistDiscoveredDevices(TENANT_ID, [device()], {
      siteId: "site-other",
    });

    expect(fake.updated[0]!.data.siteId).toBeUndefined();
    expect(fake.rows[0]!.siteId).toBe("site-original");
  });

  it("calls a device with no management surface unsupported", async () => {
    await persistDiscoveredDevices(
      TENANT_ID,
      [
        device({
          identityKey: "mac:AA:BB:CC:DD:EE:99",
          macAddress: "AA:BB:CC:DD:EE:99",
          capabilities: ["none"],
          openPorts: [],
          apiPort: null,
          apiProtocol: null,
        }),
      ],
    );

    expect(fake.created[0]!.status).toBe("unsupported");
    expect(fake.created[0]!.statusReason).toContain("no management service");
  });

  it("calls a device with a RouterOS API adoptable", async () => {
    await persistDiscoveredDevices(TENANT_ID, [device()]);

    expect(fake.created[0]!.status).toBe("discovered");
    expect(fake.created[0]!.statusReason).toBeNull();
  });
});

describe("folding sightings before writing them down", () => {
  it("writes one row for a device seen four ways", async () => {
    const merged = mergeObservations([
      {
        source: "mndp",
        macAddress: "00:0C:42:AA:BB:CC",
        ipAddress: "10.0.0.2",
        model: "RB750Gr3",
      },
      {
        source: "dhcp",
        macAddress: "00:0C:42:AA:BB:CC",
        ipAddress: "10.0.0.2",
        hostname: "edge-router",
      },
      { source: "arp", macAddress: "00:0C:42:AA:BB:CC", ipAddress: "10.0.0.2" },
      { source: "lldp", hostname: "edge-router" },
    ]);

    expect(merged).toHaveLength(1);

    const result = await persistDiscoveredDevices(TENANT_ID, merged);

    expect(fake.created).toHaveLength(1);
    expect(result.newDevices).toBe(1);
  });
});
