import assert from "node:assert/strict";
import test from "node:test";

import { enqueueRecurringJobs, RECURRING_JOBS, recurringKinds } from "./recurring";

test("usage ingestion is scheduled every fifteen minutes", () => {
  const ingestion = RECURRING_JOBS.find((job) => job.kind === "ingest_usage");

  assert.ok(ingestion, "the worker must enqueue usage ingestion for every active tenant");
  assert.equal(ingestion.everySeconds, 15 * 60);
  assert.ok(recurringKinds().includes("ingest_usage"));
});

test("fair-use enforcement is queued by successful ingestion, not independently", () => {
  assert.equal(
    RECURRING_JOBS.some((job) => job.kind === "fup_enforce"),
    false,
    "fair-use checks must follow fresh usage rollups rather than a separate recurring clock",
  );
});

test("recurring scheduler enqueues every job once per active tenant and time bucket", async () => {
  const tenants = [{ id: "tenant-a" }, { id: "tenant-b" }];
  const inserted = new Set<string>();
  const attempted: Array<{ tenantId: string; kind: string; idempotencyKey: string }> = [];
  let tenantQuery: unknown;
  const fakePrisma = {
    tenant: {
      async findMany(args: unknown) {
        tenantQuery = args;
        return tenants;
      },
    },
    jobQueue: {
      async createMany(args: { data: Array<{ tenantId: string; kind: string; idempotencyKey: string }>; skipDuplicates: boolean }) {
        assert.equal(args.skipDuplicates, true);
        const item = args.data[0];
        attempted.push(item);
        if (inserted.has(item.idempotencyKey)) return { count: 0 };
        inserted.add(item.idempotencyKey);
        return { count: 1 };
      },
    },
  } as unknown as Parameters<typeof enqueueRecurringJobs>[0];

  const now = new Date("2026-12-02T12:34:56.000Z");
  const first = await enqueueRecurringJobs(fakePrisma, now);

  assert.deepEqual(tenantQuery, {
    where: { status: { not: "suspended" } },
    select: { id: true },
  });
  assert.equal(first.tenants, 2);
  assert.equal(first.enqueued, tenants.length * RECURRING_JOBS.length);
  assert.equal(attempted.length, tenants.length * RECURRING_JOBS.length);

  for (const tenant of tenants) {
    for (const job of RECURRING_JOBS) {
      const bucket = Math.floor(now.getTime() / (job.everySeconds * 1000));
      const key = `recurring:${job.kind}:${tenant.id}:${bucket}`;
      assert.ok(inserted.has(key), `missing recurring key: ${key}`);
    }
  }

  const second = await enqueueRecurringJobs(fakePrisma, now);
  assert.equal(second.tenants, 2);
  assert.equal(second.enqueued, 0, "a repeated tick in the same bucket must not duplicate jobs");
  assert.equal(attempted.length, tenants.length * RECURRING_JOBS.length * 2);
});

test("recurring job idempotency keys advance at the configured interval", async () => {
  const keys: string[] = [];
  const fakePrisma = {
    tenant: { async findMany() { return [{ id: "tenant-a" }]; } },
    jobQueue: {
      async createMany(args: { data: Array<{ idempotencyKey: string }> }) {
        keys.push(args.data[0].idempotencyKey);
        return { count: 1 };
      },
    },
  } as unknown as Parameters<typeof enqueueRecurringJobs>[0];

  const start = new Date("2026-12-02T12:00:00.000Z");
  await enqueueRecurringJobs(fakePrisma, start);
  const firstKeys = new Set(keys);
  keys.length = 0;
  await enqueueRecurringJobs(fakePrisma, new Date(start.getTime() + 15 * 60 * 1000));
  const nextKeys = new Set(keys);

  const fifteenMinuteJobs = RECURRING_JOBS.filter((job) => job.everySeconds === 900);
  assert.ok(fifteenMinuteJobs.length > 0);
  for (const job of fifteenMinuteJobs) {
    assert.ok(
      [...firstKeys].some((key) => key.startsWith(`recurring:${job.kind}:tenant-a:`)),
    );
    assert.ok(
      [...nextKeys].some((key) => key.startsWith(`recurring:${job.kind}:tenant-a:`)),
    );
  }
  assert.notDeepEqual(firstKeys, nextKeys, "the scheduler must move to a new bucket after fifteen minutes");
});

test("prepaid prepaid expiry is scheduled every minute", () => {
  const expiry = RECURRING_JOBS.find((job) => job.kind === "expire_nonrenewing_access");
  assert.ok(expiry, "non-renewing subscriptions need an expiry worker");
  assert.equal(expiry.everySeconds, 60);
  assert.ok(recurringKinds().includes("expire_nonrenewing_access"));
});
