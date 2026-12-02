import assert from "node:assert/strict";
import test from "node:test";

import { RECURRING_JOBS, recurringKinds } from "./recurring";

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
