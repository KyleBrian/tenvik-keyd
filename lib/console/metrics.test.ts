import { describe, expect, it } from "vitest";
import { PRIMARY_METRICS, isPrimaryMetric } from "./metrics";

describe("isPrimaryMetric", () => {
  it("treats the four headline metrics as primary", () => {
    for (const key of PRIMARY_METRICS) {
      expect(isPrimaryMetric(key)).toBe(true);
    }
  });

  it("does not treat the long tail as primary", () => {
    expect(isPrimaryMetric("dormant")).toBe(false);
    expect(isPrimaryMetric("max_login_requests")).toBe(false);
  });

  it("has exactly four headline metrics", () => {
    expect(PRIMARY_METRICS).toHaveLength(4);
  });
});
