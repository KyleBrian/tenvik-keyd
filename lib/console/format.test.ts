import { describe, expect, it } from "vitest";
import { formatDayCount, formatExpiry } from "./format";

const NOW = new Date("2026-11-25T12:00:00.000Z");

describe("formatExpiry", () => {
  it("counts a period that has run out as overdue", () => {
    const result = formatExpiry(new Date("2026-11-22T12:00:00.000Z"), NOW);
    expect(result).toEqual({ label: "overdue 3d", tone: "bad" });
  });

  it("says ends today on the last day", () => {
    const result = formatExpiry(new Date("2026-11-25T18:00:00.000Z"), NOW);
    expect(result.label).toBe("ends today");
    expect(result.tone).toBe("warn");
  });

  it("counts down inside the warning window", () => {
    const result = formatExpiry(new Date("2026-11-27T12:00:00.000Z"), NOW);
    expect(result).toEqual({ label: "in 2d", tone: "warn" });
  });

  it("falls back to a date outside the warning window", () => {
    const result = formatExpiry(new Date("2026-12-06T12:00:00.000Z"), NOW);
    expect(result).toEqual({ label: "2026-12-06", tone: "neutral" });
  });

  it("treats the boundary of the warning window as a warning", () => {
    const result = formatExpiry(new Date("2026-12-02T12:00:00.000Z"), NOW);
    expect(result).toEqual({ label: "in 7d", tone: "warn" });
  });
});

describe("formatDayCount", () => {
  it("never says negative days", () => {
    expect(formatDayCount(-4)).toBe("4d");
  });

  it("says nothing about a zero", () => {
    expect(formatDayCount(0)).toBe("today");
  });
});
