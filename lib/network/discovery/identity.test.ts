/**
 * Tests for the identity module: what a device IS, and when two sightings
 * are the same device.
 *
 * WHY THIS FILE IS THE IMPORTANT ONE
 *
 * The whole zero-touch flow rests on a single claim: that the platform
 * can tell one piece of hardware from another, even when it is described
 * differently by each mechanism that saw it.
 *
 * MNDP reports a MAC address and no hostname. The DHCP server reports a
 * hostname and a MAC address in a different format. A subnet sweep
 * reports an IP address and nothing else. If those are not folded into
 * one device, one router becomes four rows and the technician is asked
 * to adopt the same box four times.
 *
 * So the tests here are mostly about the merge, and about the identity
 * key that falls out of it.
 */
import { describe, it, expect } from "vitest";
import {
  capabilitiesFor,
  classifyDevice,
  identityKeyFor,
  lookupManufacturer,
  mergeObservations,
  normaliseIp,
  normaliseMac,
  ouiFromMac,
  type DeviceObservation,
} from "./identity";

describe("normalising a MAC address", () => {
  it("puts every format into the same canonical one", () => {
    const expected = "AA:BB:CC:DD:EE:FF";

    expect(normaliseMac("aa:bb:cc:dd:ee:ff")).toBe(expected);
    expect(normaliseMac("AA:BB:CC:DD:EE:FF")).toBe(expected);
    expect(normaliseMac("aa-bb-cc-dd-ee-ff")).toBe(expected);
    expect(normaliseMac("aabbccddeeff")).toBe(expected);
    expect(normaliseMac("AABBCCDDEEFF")).toBe(expected);
  });

  it("refuses anything that is not a MAC address", () => {
    expect(normaliseMac(null)).toBeNull();
    expect(normaliseMac("")).toBeNull();
    expect(normaliseMac("aa:bb:cc:dd:ee")).toBeNull();
    expect(normaliseMac("aa:bb:cc:dd:ee:ff:00")).toBeNull();
    expect(normaliseMac("not a mac")).toBeNull();
    expect(normaliseMac("aa:bb:cc:dd:ee:zz")).toBeNull();
  });
});

describe("normalising an address", () => {
  it("keeps a valid address and drops the leading zeros", () => {
    expect(normaliseIp("192.168.1.10")).toBe("192.168.1.10");
    expect(normaliseIp("010.000.000.001")).toBe("10.0.0.1");
    expect(normaliseIp(" 10.0.0.1 ")).toBe("10.0.0.1");
  });

  it("refuses an address that is not one", () => {
    expect(normaliseIp("192.168.1.256")).toBeNull();
    expect(normaliseIp("192.168.1")).toBeNull();
    expect(normaliseIp("example.com")).toBeNull();
    expect(normaliseIp(null)).toBeNull();
  });

  /**
   * The unspecified address is the absence of an address.
   *
   * Observed on a real RB941-2nD straight out of the box: identity "mikrotik",
   * two minutes of uptime, and 0.0.0.0 in the address column of everything
   * that asked it. It has to normalise to null so the device is listed as
   * unaddressed rather than as reachable — and so nothing ever opens a
   * connection to 0.0.0.0, which on this machine and on Linux means "this
   * host".
   */
  it("treats 0.0.0.0 as no address at all", () => {
    expect(normaliseIp("0.0.0.0")).toBeNull();
    expect(normaliseIp("  0.0.0.0  ")).toBeNull();
    expect(normaliseIp("000.000.000.000")).toBeNull();
  });

  it("still accepts the addresses that only look similar", () => {
    expect(normaliseIp("0.0.0.1")).toBe("0.0.0.1");
    expect(normaliseIp("10.0.0.0")).toBe("10.0.0.0");
    expect(normaliseIp("255.255.255.255")).toBe("255.255.255.255");
  });
});

describe("the manufacturer table", () => {
  it("knows the hardware an ISP actually meets", () => {
    expect(lookupManufacturer("00:0C:42:11:22:33")).toBe("MikroTik");
    expect(lookupManufacturer("64:3F:0E:AA:BB:CC")).toBe("MikroTik");
  });

  it("prefers what the device said about itself over the table", () => {
    expect(lookupManufacturer("00:0C:42:11:22:33", "Acme Networks")).toBe(
      "Acme Networks",
    );
  });

  it("says nothing rather than guessing", () => {
    expect(lookupManufacturer("11:22:33:44:55:66")).toBeNull();
  });

  it("will not name a vendor for a randomised address", () => {
    // A locally-administered address has no vendor: the bit that says so
    // is set in the first octet.
    expect(ouiFromMac("02:00:00:00:00:01")).toBeNull();
    expect(lookupManufacturer("02:00:00:00:00:01")).toBeNull();
  });
});

describe("classifying a device", () => {
  it("calls a thing that speaks the RouterOS API a router", () => {
    expect(
      classifyDevice({ model: null, capabilities: ["api"], openPorts: [8728] }),
    ).toBe("router");
  });

  it("calls a MikroTik by name a router", () => {
    expect(
      classifyDevice({ model: "CCR2004-1G-12S+2XS", capabilities: [] }),
    ).toBe("router");
  });

  it("calls an access point an access point", () => {
    expect(
      classifyDevice({ model: "Ubiquiti UniFi AP AC", capabilities: [] }),
    ).toBe("access_point");
  });

  it("calls a printer a printer", () => {
    expect(
      classifyDevice({ model: "HP LaserJet M404", capabilities: [] }),
    ).toBe("printer");
  });

  it("says unknown rather than guessing", () => {
    expect(classifyDevice({ model: null, capabilities: [] })).toBe("unknown");
  });
});

describe("the capabilities of a device", () => {
  it("names only the services that answered", () => {
    expect(capabilitiesFor([8728, 80])).toEqual(["api", "web"]);
    expect(capabilitiesFor([8291, 22])).toEqual(["ssh", "winbox"]);
  });

  it("says none when nothing answered", () => {
    expect(capabilitiesFor([])).toEqual(["none"]);
  });
});

describe("the identity key", () => {
  it("prefers the MAC address", () => {
    expect(
      identityKeyFor({
        macAddress: "AA:BB:CC:DD:EE:FF",
        ipAddress: "10.0.0.1",
        hostname: "core",
      }),
    ).toBe("mac:AA:BB:CC:DD:EE:FF");
  });

  it("falls back to the address, then the name", () => {
    expect(
      identityKeyFor({ macAddress: null, ipAddress: "10.0.0.1", hostname: "core" }),
    ).toBe("ip:10.0.0.1");

    expect(
      identityKeyFor({ macAddress: null, ipAddress: null, hostname: "core" }),
    ).toBe("name:core");
  });
});

describe("merging sightings", () => {
  it("folds one device seen four ways into one device", () => {
    // The same MikroTik, described four different ways by four
    // mechanisms that each know a different subset of the truth.
    const sightings: DeviceObservation[] = [
      // MNDP: a MAC address and a board name, no hostname.
      {
        source: "mndp",
        macAddress: "00:0C:42:AA:BB:CC",
        ipAddress: "10.0.0.2",
        model: "RB750Gr3",
        osVersion: "7.1",
        manufacturer: "MikroTik",
      },
      // DHCP: a hostname and a MAC address, no model.
      {
        source: "dhcp",
        macAddress: "00-0C-42-AA-BB-CC",
        ipAddress: "10.0.0.2",
        hostname: "edge-router",
      },
      // ARP: a MAC address and an address.
      {
        source: "arp",
        macAddress: "00:0c:42:aa:bb:cc",
        ipAddress: "10.0.0.2",
      },
      // LLDP: the name and the description, no MAC address at all.
      {
        source: "lldp",
        hostname: "edge-router",
        model: "RB750Gr3",
      },
    ];

    const merged = mergeObservations(sightings);

    expect(merged).toHaveLength(1);
    expect(merged[0]!.macAddress).toBe("00:0C:42:AA:BB:CC");
    expect(merged[0]!.ipAddress).toBe("10.0.0.2");
    expect(merged[0]!.hostname).toBe("edge-router");
    expect(merged[0]!.model).toBe("RB750Gr3");
    expect(merged[0]!.osVersion).toBe("7.1");
    expect(merged[0]!.manufacturer).toBe("MikroTik");
    expect(merged[0]!.sources.sort()).toEqual(["arp", "dhcp", "lldp", "mndp"]);
  });

  it("keeps two different devices apart", () => {
    const merged = mergeObservations([
      { source: "arp", macAddress: "00:0C:42:AA:BB:01", ipAddress: "10.0.0.1" },
      { source: "arp", macAddress: "00:0C:42:AA:BB:02", ipAddress: "10.0.0.2" },
    ]);

    expect(merged).toHaveLength(2);
  });

  it("does not merge two devices that share a hostname but nothing else", () => {
    // Two devices on different subnets can both be called "router" and
    // they are still two devices. The hostname is the weakest key, and it
    // is not allowed to merge things on its own when an address is
    // present.
    const merged = mergeObservations([
      { source: "dhcp", hostname: "router", ipAddress: "10.0.0.1" },
      { source: "dhcp", hostname: "router", ipAddress: "192.168.1.1" },
    ]);

    expect(merged).toHaveLength(2);
  });

  it("does link a sighting that has nothing but a name", () => {
    // LLDP often reports a name and a description and nothing else. That
    // sighting is the same device as the one that reported the name and
    // an address, so they must not end up as two rows.
    const merged = mergeObservations([
      { source: "lldp", hostname: "core-sw" },
      { source: "arp", hostname: "core-sw", ipAddress: "10.0.0.7" },
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0]!.ipAddress).toBe("10.0.0.7");
    expect(merged[0]!.hostname).toBe("core-sw");
  });

  it("unions the ports every sighting saw", () => {
    const merged = mergeObservations([
      { source: "scan", macAddress: "00:0C:42:AA:BB:CC", openPorts: [8728] },
      { source: "arp", macAddress: "00:0C:42:AA:BB:CC", openPorts: [80, 22] },
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0]!.openPorts).toEqual([22, 80, 8728]);
    expect(merged[0]!.capabilities).toEqual(["api", "ssh", "web"]);
  });

  it("keeps the metadata from every sighting", () => {
    const merged = mergeObservations([
      {
        source: "mndp",
        macAddress: "00:0C:42:AA:BB:CC",
        metadata: { interface: "ether1" },
      },
      {
        source: "lldp",
        macAddress: "00:0C:42:AA:BB:CC",
        metadata: { portId: "Gi0/2" },
      },
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0]!.metadata).toEqual({ interface: "ether1", portId: "Gi0/2" });
  });

  it("copes with an empty list", () => {
    expect(mergeObservations([])).toEqual([]);
  });

  it("keeps a sighting with only a hostname", () => {
    const merged = mergeObservations([{ source: "lldp", hostname: "core" }]);

    expect(merged).toHaveLength(1);
    expect(merged[0]!.identityKey).toBe("name:core");
  });
});
