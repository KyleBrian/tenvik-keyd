/**
 * Tests for the discovery job handlers.
 *
 * WHY THE REGISTRATION MATTERS MORE THAN THE BEHAVIOUR
 *
 * The dispatcher looks a handler up by kind and marks the job FAILED if
 * there is no handler for it. A recurring job with no handler burns its
 * retries every bucket and the work never happens — and it looks like it
 * is happening, because the handler is registered and the queue is
 * filling up.
 *
 * So the registration is checked first, and the behaviour second.
 *
 * The database is mocked. The point of these tests is the shape of the
 * job — what it does with a router that is offline, and what it reports
 * back — not the Prisma calls.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  SYNC_NETWORK_DEVICES_JOB,
  PRUNE_DISCOVERED_DEVICES_JOB,
  handleSyncNetworkDevices,
  handlePruneDiscoveredDevices,
} from "./discovery";
import { getJobHandler, listJobHandlers } from "@/lib/worker/registry";
import { withTenant, type TenantClient } from "@/lib/db";

vi.mock("@/lib/db", () => ({ withTenant: vi.fn() }));

const TENANT_ID = "tenant-1";

/**
 * The transaction client, by hand.
 *
 * The router list is what the sync reads, and the update is what it
 * writes back.
 */
function fakeTx(options: { routers?: Array<Record<string, unknown>> } = {}) {
  const updates: Array<{ id: string; data: Record<string, unknown> }> = [];

  return {
    updates,
    tx: {
      nasDevice: {
        findMany: vi.fn().mockResolvedValue(options.routers ?? []),
        update: vi.fn().mockImplementation(async ({ where, data }: never) => {
          updates.push({
            id: (where as { id: string }).id,
            data: data as Record<string, unknown>,
          });
          return { id: (where as { id: string }).id };
        }),
      },
      discoveredDevice: {
        count: vi.fn().mockResolvedValue(0),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    },
  };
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

describe("registration", () => {
  it("registers both handlers where the queue can find them", () => {
    expect(getJobHandler(SYNC_NETWORK_DEVICES_JOB)).toBe(
      handleSyncNetworkDevices,
    );
    expect(getJobHandler(PRUNE_DISCOVERED_DEVICES_JOB)).toBe(
      handlePruneDiscoveredDevices,
    );
  });

  it("keeps the registry the single place handlers are found", () => {
    const registered = listJobHandlers();
    expect(registered).toContain(SYNC_NETWORK_DEVICES_JOB);
    expect(registered).toContain(PRUNE_DISCOVERED_DEVICES_JOB);
  });

  it("has no handler for a kind nobody owns, so the dispatcher fails loudly", () => {
    expect(getJobHandler("no_such_job_kind")).toBeUndefined();
  });
});

describe("syncing the network", () => {
  it("does nothing and says so when there are no routers", async () => {
    const result = await handleSyncNetworkDevices({
      jobId: "job-1",
      kind: SYNC_NETWORK_DEVICES_JOB,
      tenantId: TENANT_ID,
      payload: {},
      attempts: 1,
    });

    expect(result.ok).toBe(true);
    expect(result.detail).toContain("Synced 0 router(s)");
  });

  it("runs in the tenant's own context", async () => {
    await handleSyncNetworkDevices({
      jobId: "job-1",
      kind: SYNC_NETWORK_DEVICES_JOB,
      tenantId: TENANT_ID,
      payload: {},
      attempts: 1,
    });

    expect(withTenant).toHaveBeenCalledWith(TENANT_ID, expect.any(Function));
  });

  it("records a router with no credentials as unknown rather than offline", async () => {
    fake = fakeTx({
      routers: [
        {
          id: "nas-1",
          name: "Westlands Core",
          nasName: "10.0.0.1",
          ipAddress: "10.0.0.1",
          routerUsername: null,
          routerPassword: null,
          siteId: null,
        },
      ],
    });
    vi.mocked(withTenant).mockImplementation(
      async (_tenantId, fn) => fn(fake.tx as unknown as TenantClient),
    );

    const result = await handleSyncNetworkDevices({
      jobId: "job-1",
      kind: SYNC_NETWORK_DEVICES_JOB,
      tenantId: TENANT_ID,
      payload: {},
      attempts: 1,
    });

    expect(result.ok).toBe(true);
    // "Unknown" and "offline" are different answers, and only one of
    // them tells the operator what to do. The router has not gone dark —
    // it simply has nothing to log in with.
    expect(result.detail).toContain("0 offline");
    expect(result.detail).toContain("1 unknown");
    expect(result.detail).toContain("no RouterOS credentials");
  });
});

describe("pruning the discovery list", () => {
  it("says how many devices it forgot", async () => {
    fake.tx.discoveredDevice.deleteMany.mockResolvedValue({ count: 4 } as never);

    const result = await handlePruneDiscoveredDevices({
      jobId: "job-1",
      kind: PRUNE_DISCOVERED_DEVICES_JOB,
      tenantId: TENANT_ID,
      payload: {},
      attempts: 1,
    });

    expect(result.ok).toBe(true);
    expect(result.detail).toContain("Pruned 4 discovered device(s)");
  });

  it("never prunes an adopted device", async () => {
    await handlePruneDiscoveredDevices({
      jobId: "job-1",
      kind: PRUNE_DISCOVERED_DEVICES_JOB,
      tenantId: TENANT_ID,
      payload: {},
      attempts: 1,
    });

    const call = fake.tx.discoveredDevice.deleteMany.mock.calls[0]![0] as {
      where: Record<string, unknown>;
    };

    // An adopted device is a managed router. Whether it is answering
    // right now is a different question.
    expect(call.where.adoptedNasDeviceId).toBeNull();
    expect((call.where.status as { in: string[] }).in).toEqual([
      "unreachable",
      "ignored",
    ]);
  });
});
