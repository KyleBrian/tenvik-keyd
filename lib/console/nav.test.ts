import { describe, expect, it } from "vitest";
import { collapsedByDefault, navGroups } from "./nav";

describe("collapsedByDefault", () => {
  it("collapses the network group", () => {
    expect(collapsedByDefault("Network")).toBe(true);
  });

  it("leaves the groups an operator uses every day open", () => {
    expect(collapsedByDefault("Overview")).toBe(false);
    expect(collapsedByDefault("Subscribers")).toBe(false);
    expect(collapsedByDefault("Billing")).toBe(false);
  });
});

describe("navGroups", () => {
  it("returns the groups in the order they are declared", () => {
    const groups = navGroups([
      { group: "Overview", items: [{ label: "Dashboard" }] },
      { group: "Billing", items: [{ label: "Invoices" }] },
    ]);
    expect(groups.map((g) => g.group)).toEqual(["Overview", "Billing"]);
  });
});
