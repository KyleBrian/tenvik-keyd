/**
 * What a device IS.
 *
 * THE PROBLEM THIS SOLVES
 *
 * A MikroTik does not live alone on a network. There are switches, access
 * points, phones, laptops, printers and cameras on the same wire, and every
 * discovery mechanism the platform has sees all of them:
 *
 *   MNDP        sees the MikroTiks and the MikroTik-ish things
 *   LLDP/CDP    sees the switches and the access points
 *   DHCP        sees everything that asks for an address
 *   ARP         sees everything that has talked to the router
 *   SNMP        sees whatever is configured to answer
 *   a sweep     sees everything with a listening port
 *
 * And they all see the SAME device more than once. A MikroTik seen by
 * MNDP and by the DHCP server is one box, and the platform must not turn
 * it into two rows.
 *
 * So this module answers three questions:
 *
 *   1. Are these two sightings the same device?  → the identity key
 *   2. What is this device?                      → the identity record
 *   3. Who made it?                              → the OUI table
 *
 * WHY THE MERGE IS A GRAPH AND NOT A KEY LOOKUP
 *
 * The obvious approach is to compute a key and look it up. It does not
 * work, because the mechanisms do not all report the same fields.
 *
 * MNDP reports a MAC address but no hostname. The DHCP server reports a
 * hostname but a MAC address in a different format. A subnet sweep reports
 * an IP address and a MAC and nothing else. So a single device can arrive
 * with a MAC under one key and without one under another, and the
 * key-lookup approach files it under two keys.
 *
 * So the sightings are merged by CONNECTEDNESS instead: two sightings are
 * the same device if they share any strong identifier — the MAC, the IP
 * or the hostname. That is a union-find over the sightings, and it is what
 * makes "seen by four mechanisms" reliably mean one device.
 *
 * WHY THE MAC ADDRESS WINS
 *
 * When the merged device has a MAC address, that is its identity. It does
 * not change when the DHCP lease moves, when the operator renames the
 * router, or when it is given a new IP address.
 *
 * An IP address is the fallback, and it is a weaker key: a device that
 * asks for an address, releases it and gets the same one back is the same
 * device, but a device that gets a DIFFERENT address is not, and the
 * platform would then have two rows for one box.
 *
 * The hostname is weaker still, and it is the last resort before giving up
 * and keying on the address alone.
 */

/** How a sighting was obtained. */
export type DiscoverySource =
  | "mndp"
  | "lldp"
  | "cdp"
  | "dhcp"
  | "arp"
  | "snmp"
  | "scan"
  | "manual"
  | "collector";

/** What kind of thing the platform thinks it found. */
export type DeviceType =
  | "router"
  | "switch"
  | "access_point"
  | "phone"
  | "computer"
  | "printer"
  | "camera"
  | "nas"
  | "unknown";

/**
 * What the platform can do with a device.
 *
 * These are the management surfaces that actually answered. A surface that
 * might work but did not answer is not listed, because the list is read by
 * an operator deciding what to try next, and a guess in that list is a
 * promise the platform does not keep.
 */
export type DeviceCapability =
  | "api"
  | "api-ssl"
  | "web"
  | "winbox"
  | "ssh"
  | "snmp"
  | "none";

/**
 * One sighting of one device.
 *
 * A sighting is what ONE mechanism reported. The merge below folds several
 * of these into one device.
 */
export interface DeviceObservation {
  ipAddress?: string | null;
  macAddress?: string | null;
  hostname?: string | null;
  manufacturer?: string | null;
  model?: string | null;
  osVersion?: string | null;
  serialNumber?: string | null;
  deviceType?: DeviceType | null;
  vendor?: string | null;
  source: DiscoverySource;
  /** The port the RouterOS API answered on, when it answered. */
  apiPort?: number | null;
  /** api | api-ssl — which RouterOS API port answered. */
  apiProtocol?: string | null;
  webPort?: number | null;
  sshPort?: number | null;
  openPorts?: number[];
  capabilities?: DeviceCapability[];
  /** Anything else the mechanism reported that has no column of its own. */
  metadata?: Record<string, unknown>;
}

/**
 * A device, after the sightings have been merged.
 */
export interface MergedDevice {
  identityKey: string;
  ipAddress: string | null;
  macAddress: string | null;
  hostname: string | null;
  manufacturer: string | null;
  model: string | null;
  osVersion: string | null;
  serialNumber: string | null;
  deviceType: DeviceType;
  vendor: string | null;
  sources: DiscoverySource[];
  apiPort: number | null;
  apiProtocol: string | null;
  webPort: number | null;
  sshPort: number | null;
  openPorts: number[];
  capabilities: DeviceCapability[];
  metadata: Record<string, unknown>;
}

/** The ports the platform recognises by name. */
export const KNOWN_PORTS: Record<number, string> = {
  22: "ssh",
  80: "web",
  443: "web-ssl",
  8291: "winbox",
  8728: "api",
  8729: "api-ssl",
  161: "snmp",
};

/**
 * Normalise a MAC address to the canonical uppercase colon form.
 *
 * The mechanisms disagree about format. RouterOS writes "AA:BB:CC:DD:EE:FF",
 * a DHCP lease writes the same thing, some switches write "aa-bb-cc-dd-ee-ff",
 * and the Linux ARP table writes "aa:bb:cc:dd:ee:ff". They are all the
 * same address, and they must produce the same key.
 *
 * A value that is not a MAC address returns null rather than a guess. A
 * 12-character hex string with no separators is accepted, because half the
 * world's network gear writes it that way.
 */
export function normaliseMac(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;

  // Strip any separators and check that what is left is exactly 12 hex
  // digits. Anything else is not a MAC address.
  const hex = trimmed.replace(/[^0-9a-f]/g, "");
  if (hex.length !== 12 || !/^[0-9a-f]{12}$/.test(hex)) return null;

  const bytes = hex.match(/.{2}/g)!;
  return bytes.map((b) => b.toUpperCase()).join(":");
}

/**
 * Normalise an IPv4 address, or return null.
 *
 * A leading zero in an octet is dropped rather than rejected, because
 * RouterOS writes "10.0.0.1" but some gear writes "010.000.000.001" and
 * the two are the same host.
 *
 * 0.0.0.0 IS NOT AN ADDRESS, AND IT IS REJECTED HERE
 *
 * A MikroTik that has no address on an interface still appears in a
 * neighbour table, and it fills the address column with 0.0.0.0. That is not
 * a host: it is the router saying "nobody has given me one yet", and it is
 * precisely the state a brand-new RB941-2nD arrives in — identity "mikrotik",
 * uptime two minutes, board in the model column and 0.0.0.0 where the address
 * should be.
 *
 * Accepting it was wrong in three ways, and the third one is the serious one.
 *
 *   1. The console listed a device at 0.0.0.0, which reads as an address the
 *      operator can act on. It is not, so the first thing they tried was
 *      something that could not work.
 *
 *   2. It hid the real answer. A device with no address is not a failed
 *      device; it is an unconfigured one, and it needs a different thing
 *      done to it — plugged into a network that will give it a lease, or
 *      configured over MAC through Winbox. Collapsing that into an address
 *      threw the distinction away, which is the same mistake this codebase
 *      already refuses to make for a router that is merely offline.
 *
 *   3. **Connecting to 0.0.0.0 succeeds.** On Linux and on Windows it is
 *      shorthand for "this host", so an adoption attempt against a discovered
 *      device carrying 0.0.0.0 would open a TCP session to the platform's
 *      own machine — or to whatever else was listening there. The API probes
 *      refuse it, but adoption takes the address from the discovered row, so
 *      the guard has to be here, at the point the address is first believed.
 *
 * Returning null makes every caller agree without any of them needing to know
 * why: the device is listed without an address, nothing tries to reach it,
 * and the screen can say "no address yet" instead of printing a lie.
 */
export function normaliseIp(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(trimmed)) return null;

  const parts = trimmed.split(".");
  const numbers = parts.map((p) => Number.parseInt(p, 10));
  if (numbers.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;

  const normalised = numbers.join(".");

  // The unspecified address. See above: this is the absence of an address,
  // not an address, and treating it as one is how a platform ends up
  // talking to itself.
  if (normalised === "0.0.0.0") return null;

  return normalised;
}

/**
 * The vendor prefix of a MAC address, in the form "AA:BB:CC".
 *
 * Used to look the manufacturer up. A locally-administered address (the
 * second-least-significant bit of the first octet set) has no vendor, and
 * returns null — which is honest, because a randomised MAC belongs to
 * whatever made it, and the platform does not know who that is.
 */
export function ouiFromMac(mac: string | null | undefined): string | null {
  const normalised = normaliseMac(mac);
  if (!normalised) return null;

  const first = normalised.split(":")[0]!;
  const value = Number.parseInt(first, 16);

  // The locally-administered bit. A randomised MAC — which is what a
  // phone uses on a Wi-Fi network — has one, and it means "this vendor is
  // not knowable".
  if ((value & 0x02) !== 0) return null;

  return normalised.slice(0, 8);
}

/**
 * The OUI table.
 *
 * A short list of the prefixes an ISP actually meets. It is not the whole
 * IEEE registry — that is a download of megabytes and it changes weekly —
 * but it covers the hardware that turns up on an access network, and the
 * platform degrades gracefully: an unknown prefix simply gives a null
 * manufacturer, which is a worse answer and not a wrong one.
 */
export const MANUFACTURERS: Record<string, string> = {
  "00:00:0C": "Cisco",
  "00:04:96": "Ruckus",
  "00:05:86": "Juniper",
  "00:07:54": "ZTE",
  "00:08:74": "Dell",
  "00:08:9B": "Synology",
  "00:08:F4": "Tenda",
  "00:09:0F": "Fortinet",
  "00:0C:29": "VMware",
  "00:0C:42": "MikroTik",
  "00:11:32": "Synology",
  "00:12:0F": "ZTE",
  "00:13:02": "Ericsson",
  "00:13:49": "Zyxel",
  "00:14:22": "Dell",
  "00:14:6C": "Netgear",
  "00:15:5D": "Huawei",
  "00:15:6D": "Ubiquiti",
  "00:15:99": "Samsung",
  "00:16:6C": "Ruckus",
  "00:16:CC": "Zyxel",
  "00:17:A4": "Aruba",
  "00:18:39": "Cambium Networks",
  "00:1A:0A": "Zyxel",
  "00:1A:11": "Google",
  "00:1A:1E": "Aruba",
  "00:1A:2A": "Nokia",
  "00:1A:70": "Ruckus",
  "00:1A:A0": "Dell",
  "00:1B:0D": "Cisco",
  "00:1B:54": "Cisco",
  "00:1B:63": "Apple",
  "00:1B:FC": "ZTE",
  "00:1C:14": "VMware",
  "00:1C:4A": "Dell",
  "00:1C:DF": "TP-Link",
  "00:1E:10": "Huawei",
  "00:1E:67": "Intel",
  "00:1E:8F": "ZTE",
  "00:1E:C0": "Ruckus",
  "00:1F:33": "Netgear",
  "00:1F:3F": "TP-Link",
  "00:1F:FA": "Zyxel",
  "00:21:CC": "Dell",
  "00:23:AE": "Dell",
  "00:24:01": "D-Link",
  "00:26:33": "Dell",
  "00:26:9A": "Cisco",
  "00:26:B9": "Nokia",
  "00:26:BB": "Apple",
  "00:50:56": "VMware",
  "00:50:C2": "Fortinet",
  "00:80:F4": "Nokia",
  "00:A0:C8": "Zyxel",
  "00:E0:FB": "Huawei",
  "00:FF:BB": "ZTE",
  "04:3F:72": "Fortinet",
  "04:F9:F8": "Huawei",
  "08:55:31": "MikroTik",
  "18:8F:06": "ZTE",
  "18:DB:F2": "Dell",
  "18:FD:FB": "MikroTik",
  "1C:61:B4": "TP-Link",
  "1C:AF:F7": "D-Link",
  "24:4B:FE": "Aruba",
  "24:5A:4C": "Ubiquiti",
  "2C:6B:F5": "Juniper",
  "2C:C8:0A": "MikroTik",
  "30:B5:C2": "TP-Link",
  "34:97:86": "ZTE",
  "34:BE:00": "Dell",
  "3C:15:C2": "Apple",
  "3C:5A:B4": "Google",
  "3C:97:0E": "Intel",
  "44:D9:E7": "Ubiquiti",
  "48:22:54": "Ruckus",
  "48:A9:8A": "MikroTik",
  "48:DB:50": "Huawei",
  "4C:5B:00": "MikroTik",
  "50:C7:BF": "MikroTik",
  "58:1C:FC": "Nokia",
  "5C:0A:5B": "Samsung",
  "5C:3D:C6": "MikroTik",
  "60:9C:C0": "Ubiquiti",
  "64:3F:0E": "MikroTik",
  "64:62:8D": "Ericsson",
  "64:87:88": "Cisco",
  "64:CC:2E": "Xiaomi",
  "68:D7:9A": "Ubiquiti",
  "6C:3B:6B": "MikroTik",
  "70:86:C1": "Fortinet",
  "70:DB:98": "Cisco",
  "74:23:44": "Xiaomi",
  "74:4D:28": "MikroTik",
  "74:83:C2": "Ubiquiti",
  "74:AC:B9": "Ubiquiti",
  "78:47:1D": "ZTE",
  "78:4F:43": "Apple",
  "78:8A:20": "Ubiquiti",
  "78:BD:BC": "Samsung",
  "7C:C8:9C": "MikroTik",
  "8C:16:45": "Intel",
  "8C:71:F8": "Ubiquiti",
  "8C:85:80": "MikroTik",
  "8C:85:90": "Apple",
  "90:09:D0": "Synology",
  "90:6C:AC": "Fortinet",
  "94:65:9C": "Intel",
  "94:B4:0F": "Aruba",
  "9C:1C:3D": "Aruba",
  "9C:3D:CF": "MikroTik",
  "9C:53:22": "TP-Link",
  "A0:40:A0": "Netgear",
  "A0:A8:CD": "Intel",
  "A4:2B:B0": "MikroTik",
  "A4:5E:60": "Apple",
  "AC:5C:0C": "Zyxel",
  "AC:BC:32": "Apple",
  "B0:59:9F": "Aruba",
  "B4:96:91": "Intel",
  "B4:FB:E4": "Ubiquiti",
  "B8:2A:8A": "Dell",
  "B8:69:F4": "MikroTik",
  "B8:A9:4A": "Ericsson",
  "B8:CA:3A": "Dell",
  "C0:25:E9": "TP-Link",
  "C0:3F:0E": "Netgear",
  "C0:48:22": "Tenda",
  "C4:7D:74": "MikroTik",
  "D4:6A:A8": "Huawei",
  "D4:BE:D9": "Dell",
  "D4:CA:6D": "MikroTik",
  "D8:0D:17": "TP-Link",
  "D8:3A:DD": "Apple",
  "DC:9F:DB": "Ubiquiti",
  "E0:3F:82": "D-Link",
  "E0:63:DA": "Ubiquiti",
  "E0:88:FD": "ZTE",
  "E4:1D:2D": "Huawei",
  "E4:5F:01": "Samsung",
  "E4:8D:8C": "MikroTik",
  "E8:94:F6": "Tenda",
  "E8:9F:6D": "Cambium Networks",
  "EC:08:6B": "TP-Link",
  "F0:18:98": "Apple",
  "F0:24:48": "Dell",
  "F0:9F:C2": "Ubiquiti",
  "F4:92:BF": "MikroTik",
  "F4:F5:D8": "Google",
  "F8:0F:6D": "Ruckus",
  "F8:A4:5F": "Xiaomi",
  "F8:B1:2A": "Dell",
};/**
 * The manufacturer of a MAC address, when the platform knows it.
 *
 * The observation's own manufacturer wins when it has one: a MikroTik that
 * reports its own name is more reliable than a table.
 */
export function lookupManufacturer(
  mac: string | null | undefined,
  reported: string | null | undefined = null,
): string | null {
  if (reported && reported.trim().length > 0) return reported.trim();
  const oui = ouiFromMac(mac);
  if (!oui) return null;
  return MANUFACTURERS[oui] ?? null;
}

/**
 * Guess what kind of device this is.
 *
 * This is a guess, and it is recorded as one. The platform often cannot
 * know for certain: a MikroTik with no model reported might be a router or
 * a switch, and a switch with no model reported might be a switch.
 *
 * The order of the tests matters — the specific answers come first, and
 * the generic ones last.
 */
export function classifyDevice(
  observation: Pick<
    DeviceObservation,
    "model" | "deviceType" | "hostname" | "openPorts" | "capabilities"
  >,
): DeviceType {
  // An explicit classification from the mechanism wins.
  if (observation.deviceType) return observation.deviceType;

  const model = (observation.model ?? "").toLowerCase();
  const hostname = (observation.hostname ?? "").toLowerCase();
  const text = `${model} ${hostname}`;

  if (/access ?point|\bap\b|ubnt|unifi|airmax|mikrotik\s*(m|rb)/i.test(text)) {
    return "access_point";
  }
  if (/printer|brother|canon|epson|hp\s*(laser|office)/i.test(text)) {
    return "printer";
  }
  if (/camera|dvr|nvr|hikvision|dahua|reolink/i.test(text)) {
    return "camera";
  }
  if (/\bnas\b|synology|qnap|drobo|diskstation/i.test(text)) {
    return "nas";
  }
  if (/iphone|android|pixel|samsung|galaxy|oneplus|xiaomi/i.test(text)) {
    return "phone";
  }
  if (/laptop|desktop|macbook|thinkpad|notebook|pc\b/i.test(text)) {
    return "computer";
  }

  // A MikroTik that speaks the RouterOS API is a router. A MikroTik that
  // only answered the web page might be a switch in routerboard clothing.
  if (observation.capabilities?.includes("api")) return "router";

  if (
    /crc|ccr|hap|hxx|rb\d|routerboard|mikrotik|edgerouter|er\d/i.test(text)
  ) {
    return "router";
  }
  if (/crs\s*\d|mds|switch|ts\d/i.test(text)) {
    return "switch";
  }
  if (/\bcatalog|usb|wifi|wireless/i.test(text)) {
    return "access_point";
  }

  return "unknown";
}

/**
 * The capabilities of a device, from the ports that answered.
 *
 * A device with no management surface at all has the capability "none",
 * which is worth recording explicitly: "we found it and it cannot be
 * managed" is a different answer from "we found nothing".
 */
export function capabilitiesFor(
  openPorts: number[],
  declared: DeviceCapability[] = [],
): DeviceCapability[] {
  const capabilities = new Set<DeviceCapability>(declared);

  for (const port of openPorts) {
    switch (port) {
      case 8728:
        capabilities.add("api");
        break;
      case 8729:
        capabilities.add("api-ssl");
        break;
      case 80:
      case 443:
        capabilities.add("web");
        break;
      case 8291:
        capabilities.add("winbox");
        break;
      case 22:
        capabilities.add("ssh");
        break;
      case 161:
        capabilities.add("snmp");
        break;
    }
  }

  if (capabilities.size === 0) capabilities.add("none");
  return [...capabilities].sort();
}

/**
 * The identity key of a merged device.
 *
 * The MAC address wins, because it is the identifier that survives a
 * re-addressing. The IP address is next, and the hostname is last.
 */
export function identityKeyFor(device: {
  macAddress: string | null;
  ipAddress: string | null;
  hostname: string | null;
}): string {
  if (device.macAddress) return `mac:${device.macAddress}`;
  if (device.ipAddress) return `ip:${device.ipAddress}`;
  if (device.hostname) return `name:${device.hostname.toLowerCase()}`;
  return "unknown";
}

/**
 * The strong identifiers of a sighting, used to decide whether two
 * sightings are the same device.
 *
 * The MAC address and the address are strong: they identify a device on
 * its own. The hostname is NOT, and it is handled separately — see
 * `mergeObservations`.
 */
function identifiersOf(observation: DeviceObservation): string[] {
  const ids: string[] = [];
  const mac = normaliseMac(observation.macAddress);
  const ip = normaliseIp(observation.ipAddress);

  if (mac) ids.push(`mac:${mac}`);
  if (ip) ids.push(`ip:${ip}`);

  return ids;
}

/**
 * Merge a list of sightings into the devices they describe.
 *
 * Two sightings are the same device when they share a MAC address, or
 * share an address.
 *
 * THEY ARE NOT THE SAME DEVICE JUST BECAUSE THEY SHARE A HOSTNAME.
 *
 * Hostnames collide. Two phones on the same site can both be called
 * "android-4f2a", two routers in different towns can both be called
 * "router", and a DHCP server hands out the name from the client's
 * request without checking whether anybody else is using it.
 *
 * Merging on the hostname would therefore file two different pieces of
 * hardware under one row — and the technician would then adopt one of
 * them with the other's credentials.
 *
 * So the hostname is used to link a sighting ONLY when that sighting has
 * nothing else to identify it by. An LLDP neighbour that reported a name
 * and no address is linked to the sighting that reported the same name
 * and an address; two DHCP leases that happen to share a name are not.
 *
 * Splitting a device that moved is the safer failure. Two rows can be
 * reconciled later — and they are, as soon as a MAC address turns up.
 * Merging two different devices cannot be undone.
 */
export function mergeObservations(
  observations: DeviceObservation[],
): MergedDevice[] {
  if (observations.length === 0) return [];

  // Union-find over the sightings.
  const parent = observations.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) root = parent[root]!;
    let cursor = index;
    while (parent[cursor] !== root) {
      const next = parent[cursor]!;
      parent[cursor] = root;
      cursor = next;
    }
    return root;
  };
  const union = (a: number, b: number): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootB] = rootA;
  };

  // Index every strong identifier to the sightings that carry it.
  const byIdentifier = new Map<string, number[]>();
  observations.forEach((observation, index) => {
    for (const id of identifiersOf(observation)) {
      const existing = byIdentifier.get(id);
      if (existing) existing.push(index);
      else byIdentifier.set(id, [index]);
    }
  });

  for (const indices of byIdentifier.values()) {
    for (let i = 1; i < indices.length; i++) {
      union(indices[0]!, indices[i]!);
    }
  }

  // The hostname, handled with the care it needs.
  //
  // A sighting with a hostname but no address and no MAC address is
  // linked to the others that carry the same hostname. Two sightings that
  // BOTH have an address are not linked on the hostname alone.
  const byHostname = new Map<string, number[]>();
  observations.forEach((observation, index) => {
    const hostname = observation.hostname?.trim().toLowerCase();
    if (!hostname) return;
    const existing = byHostname.get(hostname);
    if (existing) existing.push(index);
    else byHostname.set(hostname, [index]);
  });

  for (const indices of byHostname.values()) {
    const weak = indices.filter(
      (index) =>
        !normaliseMac(observations[index]!.macAddress) &&
        !normaliseIp(observations[index]!.ipAddress),
    );
    if (weak.length === 0) continue;

    // Everything that has a name and nothing else joins the group.
    for (let i = 1; i < weak.length; i++) union(weak[0]!, weak[i]!);

    // And so does the first sighting that has a name AND an address. Only
    // the first: a second sighting with a different address is a
    // different device that happens to share the name.
    const strong = indices.find((index) => !weak.includes(index));
    if (strong !== undefined) union(weak[0]!, strong);
  }

  // Gather the sightings into their groups.
  const groups = new Map<number, number[]>();
  observations.forEach((_, index) => {
    const root = find(index);
    const group = groups.get(root);
    if (group) group.push(index);
    else groups.set(root, [index]);
  });

  const merged: MergedDevice[] = [];

  for (const indices of groups.values()) {
    const sightings = indices.map((index) => observations[index]!);

    const macAddress =
      sightings.map((s) => normaliseMac(s.macAddress)).find(Boolean) ?? null;
    const ipAddress =
      sightings.map((s) => normaliseIp(s.ipAddress)).find(Boolean) ?? null;
    const hostname =
      sightings
        .map((s) => s.hostname?.trim())
        .find((value) => Boolean(value && value.length > 0)) ?? null;
    const model =
      sightings.map((s) => s.model?.trim()).find((v) => Boolean(v)) ?? null;
    const osVersion =
      sightings.map((s) => s.osVersion?.trim()).find((v) => Boolean(v)) ?? null;
    const serialNumber =
      sightings.map((s) => s.serialNumber?.trim()).find((v) => Boolean(v)) ??
      null;
    const manufacturer = lookupManufacturer(
      macAddress,
      sightings.map((s) => s.manufacturer?.trim()).find((v) => Boolean(v)) ??
        null,
    );
    const vendor =
      sightings.map((s) => s.vendor?.trim()).find((v) => Boolean(v)) ?? null;

    // The ports are the union across every sighting, because each
    // mechanism sees a different set of them.
    const openPorts = new Set<number>();
    for (const sighting of sightings) {
      for (const port of sighting.openPorts ?? []) openPorts.add(port);
    }

    const apiPort =
      sightings.find((s) => s.apiPort)?.apiPort ??
      (openPorts.has(8728) ? 8728 : openPorts.has(8729) ? 8729 : null);
    const apiProtocol =
      sightings.find((s) => s.apiProtocol)?.apiProtocol ??
      (apiPort === 8728 ? "api" : apiPort === 8729 ? "api-ssl" : null);
    const webPort =
      sightings.find((s) => s.webPort)?.webPort ??
      (openPorts.has(443) ? 443 : openPorts.has(80) ? 80 : null);
    const sshPort =
      sightings.find((s) => s.sshPort)?.sshPort ??
      (openPorts.has(22) ? 22 : null);

    const declared = new Set<DeviceCapability>();
    for (const sighting of sightings) {
      for (const capability of sighting.capabilities ?? []) {
        declared.add(capability);
      }
    }

    const sources = [
      ...new Set(sightings.map((s) => s.source)),
    ] as DiscoverySource[];

    // The metadata is merged rather than replaced, so a device seen by
    // several mechanisms keeps what each of them reported.
    const metadata: Record<string, unknown> = {};
    for (const sighting of sightings) {
      for (const [key, value] of Object.entries(sighting.metadata ?? {})) {
        if (value === undefined || value === null) continue;
        if (metadata[key] === undefined) metadata[key] = value;
      }
    }

    const deviceType = classifyDevice({
      model,
      deviceType: sightings.find((s) => s.deviceType)?.deviceType ?? null,
      hostname,
      openPorts: [...openPorts],
      capabilities: [...declared],
    });

    const base = {
      ipAddress,
      macAddress,
      hostname,
      manufacturer,
      model,
      osVersion,
      serialNumber,
      deviceType,
      vendor,
      sources,
      apiPort,
      apiProtocol,
      webPort,
      sshPort,
      openPorts: [...openPorts].sort((a, b) => a - b),
      capabilities: capabilitiesFor([...openPorts], [...declared]),
      metadata,
    };

    merged.push({ identityKey: identityKeyFor(base), ...base });
  }

  merged.sort((a, b) => a.identityKey.localeCompare(b.identityKey));
  return merged;
}
