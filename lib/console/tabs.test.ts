import { describe, expect, it } from "vitest";
import { DETAIL_TABS, parseDetailTab } from "./tabs";

describe("parseDetailTab", () => {
  it("falls back to overview for an unknown tab", () => {
    expect(parseDetailTab("nonsense")).toBe("overview");
    expect(parseDetailTab(undefined)).toBe("overview");
    expect(parseDetailTab("")).toBe("overview");
  });

  it("accepts every known tab", () => {
    for (const tab of DETAIL_TABS) {
      expect(parseDetailTab(tab)).toBe(tab);
    }
  });

  it("has exactly four tabs", () => {
    expect(DETAIL_TABS).toHaveLength(4);
  });
});
