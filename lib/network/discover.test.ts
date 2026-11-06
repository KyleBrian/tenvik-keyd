/**
 * Tests for the sweep range expansion.
 *
 * WHY THIS FILE EXISTS
 *
 * The expansion of a CIDR block into the addresses to try was counting
 * OCTETS where it should have counted BITS.
 *
 * A CIDR's length says how many bits of the address are the network
 * part, so the number of bits left for hosts is 32 - prefix. A /24 has
 * eight host bits — 256 addresses. Counting octets instead gives
 * 4 - 24, which is negative, and a loop that runs from 1 to a negative
 * bound runs zero times.
 *
 * The result was that a sweep of "192.168.1.0/24" — the default value in
 * the console, and the most common thing an operator types — expanded to
 * NO addresses, touched nothing, and reported that the network was
 * empty. The sweep looked like it worked and did nothing.
 *
 * These tests are here so that cannot happen again quietly.
 */
import { describe, it, expect } from "vitest";
import { expandRange, isPrivateAddress, MAX_HOSTS } from "./discover";

describe("the private ranges", () => {
  it("accepts the ranges routers actually live on", () => {
    expect(isPrivateAddress("10.0.0.1")).toBe(true);
    expect(isPrivateAddress("172.16.0.1")).toBe(true);
    expect(isPrivateAddress("172.31.255.254")).toBe(true);
    expect(isPrivateAddress("192.168.1.1")).toBe(true);
  });

  it("refuses everything else", () => {
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
    expect(isPrivateAddress("172.32.0.1")).toBe(false);
    expect(isPrivateAddress("169.254.1.1")).toBe(false);
    expect(isPrivateAddress("not an address")).toBe(false);
  });
});

describe("expanding a CIDR block", () => {
  it("expands a /24 into every usable address", () => {
    const expanded = expandRange("192.168.1.0/24");

    expect(expanded).not.toBeNull();
    expect(expanded!.hosts).toHaveLength(MAX_HOSTS);
    expect(expanded!.hosts[0]).toBe("192.168.1.1");
    expect(expanded!.hosts[expanded!.hosts.length - 1]).toBe("192.168.1.254");
    expect(expanded!.range).toBe("192.168.1.0/24");
  });

  it("leaves out the network and the broadcast address", () => {
    const expanded = expandRange("10.0.0.0/24");

    expect(expanded!.hosts).not.toContain("10.0.0.0");
    expect(expanded!.hosts).not.toContain("10.0.0.255");
  });

  it("normalises an address typed from inside the block", () => {
    // An operator who types the router's own address into a CIDR box
    // means the block it sits in.
    const expanded = expandRange("192.168.1.55/24");

    expect(expanded!.range).toBe("192.168.1.0/24");
    expect(expanded!.hosts).toHaveLength(MAX_HOSTS);
  });

  it("expands a /25 to half of a /24", () => {
    const expanded = expandRange("10.0.0.0/25");

    expect(expanded!.hosts).toHaveLength(126);
    expect(expanded!.hosts[0]).toBe("10.0.0.1");
    expect(expanded!.hosts[125]).toBe("10.0.0.126");
  });

  it("expands a /30 to the two usable addresses", () => {
    const expanded = expandRange("10.0.0.0/30");

    expect(expanded!.hosts).toEqual(["10.0.0.1", "10.0.0.2"]);
  });

  it("expands a /32 to the one address it names", () => {
    expect(expandRange("10.0.0.7/32")!.hosts).toEqual(["10.0.0.7"]);
  });

  it("refuses a block that is too big to sweep", () => {
    // A /8 is 16 million addresses. Sweeping it is a port scan of the
    // whole private range, and it is not something to do by accident.
    expect(expandRange("10.0.0.0/8")).toBeNull();
    expect(expandRange("172.16.0.0/12")).toBeNull();
  });

  it("refuses a block that is not on a private network", () => {
    expect(expandRange("8.8.8.0/24")).toBeNull();
  });

  it("refuses a prefix that is not a prefix", () => {
    expect(expandRange("192.168.1.0/33")).toBeNull();
    expect(expandRange("192.168.1.0/23")).toBeNull();
    expect(expandRange("192.168.1.0/abc")).toBeNull();
  });
});

describe("expanding the other forms", () => {
  it("expands a partial address", () => {
    const expanded = expandRange("192.168.1.");

    expect(expanded).not.toBeNull();
    expect(expanded!.hosts).toHaveLength(254);
    expect(expanded!.range).toBe("192.168.1.0/24");
  });

  it("expands a range of the last octet", () => {
    const expanded = expandRange("192.168.1.10-40");

    expect(expanded).not.toBeNull();
    expect(expanded!.hosts).toHaveLength(31);
    expect(expanded!.hosts[0]).toBe("192.168.1.10");
    expect(expanded!.hosts[30]).toBe("192.168.1.40");
  });

  it("expands a single address", () => {
    const expanded = expandRange("192.168.1.7");

    expect(expanded).not.toBeNull();
    expect(expanded!.hosts).toEqual(["192.168.1.7"]);
  });

  it("refuses an address outside the private ranges", () => {
    expect(expandRange("8.8.8.8")).toBeNull();
    expect(expandRange("169.254.169.254")).toBeNull();
  });
});
