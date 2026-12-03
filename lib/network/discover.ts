/**
 * Finding the MikroTiks on the operator's own network.
 *
 * THE PROBLEM THIS SOLVES
 *
 * Registering a router used to mean typing its address by hand, from memory,
 * into a form — and then finding out whether the address was right by
 * watching a scan fail. An operator who has five MikroTiks in a cupboard
 * knows the addresses; an operator who has just been handed one does not, and
 * neither has the technician who is standing in front of it with a laptop.
 *
 * So the platform looks for them.
 *
 * It sweeps the operator's own subnet for the RouterOS API port, asks each
 * thing that answers whether it speaks RouterOS, and reports what it found.
 * The operator then picks the router out of a list instead of typing an
 * address out of memory.
 *
 * WHAT A SWEEP IS ALLOWED TO TOUCH
 *
 * A sweep is an outbound connection to every address in a range, and a range
 * that is not on the operator's own network is a port scan of somebody
 * else's. So the range is refused unless it is inside the private ranges
 * where routers actually live:
 *
 *   10.0.0.0/8
 *   172.16.0.0/12
 *   192.168.0.0/16
 *
 * The link-local range is refused as well, for the reason the probe refuses
 * it: 169.254.169.254 is a cloud metadata service, and a platform that can
 * be told to connect to it will hand back somebody else's credentials.
 *
 * HOW A ROUTER IS IDENTIFIED
 *
 * Two independent signals, either of which is enough:
 *
 *   1. The RouterOS API answers. A sentence is written to the socket and
 *      the reply is examined. RouterOS answers an unauthenticated command
 *      with "!trap" and "not logged in" — which is a positive identification,
 *      because no other service on that port says that.
 *
 *   2. The web interface answers. RouterOS's own web page carries the model
 *      name and the version in it, so a router can be named before anybody
 *      types a password.
 *
 * Neither signal writes anything, and neither needs a credential.
 */

import { connect } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { decodeLength, encodeSentence } from "./routeros";

/** How a router was recognised. */
export type Fingerprint = "routeros-api" | "mikrotik-web" | "unknown";

/** One router found on the network. */
export interface DiscoveredRouter {
  host: string;
  /** The port the RouterOS API answered on. */
  port: number;
  /** The model, when the web interface gave it up. */
  model: string | null;
  /** The RouterOS version, when the web interface gave it up. */
  version: string | null;
  /** The identity set on the router, when it could be read. */
  identity: string | null;
  /** How it was recognised. */
  fingerprint: Fingerprint;
  /** Other ports that answered. */
  openPorts: number[];
}

/** The result of a sweep. */
export interface DiscoveryResult {
  /** The range that was swept. */
  range: string;
  /** How many addresses were tried. */
  hostsChecked: number;
  /** How many addresses had something listening. */
  openHosts: number;
  /** Every address with at least one scanned TCP port responding. */
  reachableHosts: string[];
  /** The routers found. */
  routers: DiscoveredRouter[];
  /** How long the sweep took, in milliseconds. */
  durationMs: number;
}

/** The ports a MikroTik is looked for on. */
export const SCANNED_PORTS = [8728, 8729, 80, 443, 8291] as const;

/**
 * The most addresses one sweep may touch. */
export const MAX_HOSTS = 254;

/**
 * A number as a dotted IPv4 address.
 *
 * The expansion works in numbers rather than in octets, because a CIDR's
 * length is a number of BITS and not a number of octets.
 */
function intToIp(value: number): string {
  return [
    Math.floor(value / 16777216) % 256,
    Math.floor(value / 65536) % 256,
    Math.floor(value / 256) % 256,
    value % 256,
  ].join(".");
}

/**
 * Is this address inside one of the private ranges?
 *
 * Routers live on private addresses. An address outside them is somebody
 * else's network, and a sweep of it is not ours to run.
 */
export function isPrivateAddress(address: string): boolean {
  const parts = address.trim().split(".").map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4) return false;
  if (parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return false;

  const [a, b] = parts as [number, number, number, number];
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

/**
 * A sweep range, expanded into the addresses to try.
 *
 * Accepts:
 *
 *   192.168.1.0/24    a CIDR block
 *   192.168.1.        a partial address — the last octet runs
 *   192.168.1.1-20   a range of the last octet
 *   192.168.1.7      one address
 *
 * Anything that resolves outside the private ranges is refused, and so is a
 * range larger than MAX_HOSTS addresses.
 *
 * WHY THE CIDR CASE USES 32 - prefix AND NOT 4 - prefix
 *
 * A CIDR's length says how many bits of the address are the NETWORK part,
 * so the number of bits left for hosts is 32 - prefix. A /24 has eight
 * host bits, which is 256 addresses.
 *
 * The number of octets is something else entirely: a /24 is three octets
 * of network and one of hosts, but a /25 is still one octet of hosts —
 * only half of it. Counting octets and counting bits are different
 * operations, and a sweep that counted octets would expand a /24 to no
 * addresses at all — which is to say, it would sweep nothing and report
 * that the network was empty.
 *
 * So the expansion works in bits, and the network and broadcast addresses
 * are left out: neither can be given to a device, and probing them is
 * wasted effort.
 */
export function expandRange(input: string): { hosts: string[]; range: string } | null {
  const text = input.trim();
  if (!text) return null;

  // A CIDR block.
  if (text.includes("/")) {
    const [baseText, prefixText] = text.split("/");
    const prefix = Number.parseInt(prefixText ?? "", 10);
    if (!baseText || !Number.isInteger(prefix) || prefix < 24 || prefix > 32) {
      return null;
    }
    const base = baseText.trim();
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(base)) return null;
    const baseParts = base.split(".").map((p) => Number.parseInt(p, 10));
    if (baseParts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return null;
    if (!isPrivateAddress(base)) return null;

    // The address as a number.
    //
    // Plain arithmetic and not a bitwise OR: an IPv4 address is 32 bits
    // and does not fit in a signed 32-bit integer, so `| 0` would wrap
    // 192.168.1.0 into a negative number.
    const baseValue =
      (baseParts[0]! * 256 + baseParts[1]!) * 65536 +
      baseParts[2]! * 256 +
      baseParts[3]!;

    // The number of addresses in the block, and therefore the number of
    // bits of host in it.
    const size = 2 ** (32 - prefix);

    // The network address of the block. 192.168.1.55/24 and 192.168.1.0/24
    // are the same block, and an operator who types the router's own
    // address into a CIDR box means the block it sits in.
    const networkValue = Math.floor(baseValue / size) * size;

    const hosts: string[] = [];
    if (size === 1) {
      // A /32 is one host. There is no network or broadcast to leave out.
      hosts.push(intToIp(networkValue));
    } else if (size === 2) {
      // A /31 is a point-to-point link. Both addresses are usable.
      hosts.push(intToIp(networkValue));
      hosts.push(intToIp(networkValue + 1));
    } else {
      // The network and the broadcast are not addresses anybody can have.
      for (let offset = 1; offset < size - 1; offset++) {
        hosts.push(intToIp(networkValue + offset));
      }
    }

    if (hosts.length > MAX_HOSTS) return null;
    return { hosts, range: `${intToIp(networkValue)}/${prefix}` };
  }

  // A partial address: 192.168.1.
  if (/^\d{1,3}(\.\d{1,3}){2}\.$/.test(text)) {
    // The prefix keeps its trailing dot: "192.168.1." + "1" is
    // "192.168.1.1". Taking the dot off would make "192.168.1" + "1" —
    // which is "192.168.11", a different address in a different octet,
    // and a private-range check that fails for the wrong reason.
    const prefix = text;
    if (!isPrivateAddress(`${prefix}1`)) return null;
    const hosts: string[] = [];
    for (let last = 1; last <= 254; last++) {
      hosts.push(`${prefix}${last}`);
    }
    if (hosts.length > MAX_HOSTS) return null;
    return { hosts, range: `${prefix}0/24` };
  }

  // An explicit range of the last octet: 192.168.1.10-40
  const rangeMatch = /^(\d{1,3}(?:\.\d{1,3}){2})\.(\d{1,3})-(\d{1,3})$/.exec(text);
  if (rangeMatch) {
    const prefix = rangeMatch[1]!;
    const from = Number.parseInt(rangeMatch[2]!, 10);
    const to = Number.parseInt(rangeMatch[3]!, 10);
    if (!Number.isInteger(from) || !Number.isInteger(to)) return null;
    if (from < 1 || to > 254 || from > to) return null;
    if (!isPrivateAddress(`${prefix}.${from}`)) return null;
    const hosts: string[] = [];
    for (let last = from; last <= to; last++) hosts.push(`${prefix}.${last}`);
    if (hosts.length > MAX_HOSTS) return null;
    return { hosts, range: `${prefix}.${from}-${to}` };
  }

  // One address.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(text)) {
    if (!isPrivateAddress(text)) return null;
    return { hosts: [text], range: text };
  }

  return null;
}

/** Is a TCP port open on this host? */
export async function probeTcp(
  host: string,
  port: number,
  timeoutMs: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    // A plain socket, deliberately. This asks one question — is the port
    // open — and a TLS handshake would be a slower way of asking it, and
    // would fail on a router whose certificate the client does not trust.
    const socket = connect({ host, port });
    let settled = false;
    const finish = (open: boolean) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

/**
 * Does this host speak the RouterOS API?
 *
 * A sentence is written to the socket and the reply is read. RouterOS
 * answers a command that arrives before the login with "!trap" and the
 * message "not logged in". Nothing else talks like that, so the words are
 * the identification.
 *
 * The probe writes one sentence and reads one. It never logs in and never
 * changes anything.
 */
export async function probeRouterOsApi(
  host: string,
  port: number,
  timeoutMs: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    // The api-ssl service on 8729 is the same API inside TLS. Probing it
    // in plain text can only ever fail — and failing is the expensive
    // outcome, because a router that offers ONLY api-ssl is then never
    // detected on the API at all: it is found on its web interface
    // instead, recorded with the plain API port, and then fails to be
    // adopted with a message about being unreachable.
    //
    // The router's certificate is self-signed, so the handshake is not
    // verified against a trust store. It is encrypted, which is the point.
    const useTls = port === 8729;

    const socket = useTls
      ? tlsConnect({ host, port, rejectUnauthorized: false, servername: host })
      : connect({ host, port });
    let settled = false;
    let buffer = Buffer.alloc(0);

    const finish = (isRouterOs: boolean) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(isRouterOs);
    };

    const inspect = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      const text = buffer.toString("utf8");
      if (
        text.includes("!trap") ||
        text.includes("!fatal") ||
        text.includes("!done") ||
        text.includes("=done")
      ) {
        finish(true);
        return;
      }
      // A sentence with a zero-length word is complete. If it held none of
      // the words above, this is not RouterOS.
      let offset = 0;
      while (offset < buffer.length) {
        const { len, size } = decodeLength(buffer, offset);
        if (buffer.length < offset + size + len) return; // incomplete
        offset += size + len;
        if (len === 0) {
          finish(false);
          return;
        }
      }
    };

    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once(useTls ? "secureConnect" : "connect", () => {
      socket.write(encodeSentence(["/system/resource/print"]));
    });
    socket.on("data", inspect);
    socket.once("error", () => finish(false));
    socket.once("close", () => finish(false));
  });
}

/** What the web interface gave up about a router. */
export interface WebIdentity {
  model: string | null;
  version: string | null;
  isMikrotik: boolean;
}

/**
 * Ask the router's web interface what it is.
 *
 * RouterOS's own page carries the model name and the version in it, so a
 * router can be named before anybody types a password. The page is read to
 * the first two kilobytes and then thrown away.
 */
export async function probeWebIdentity(
  host: string,
  port: number,
  timeoutMs: number,
): Promise<WebIdentity> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    let settled = false;
    let buffer = Buffer.alloc(0);

    const finish = (identity: WebIdentity) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(identity);
    };

    socket.setTimeout(timeoutMs, () =>
      finish({ model: null, version: null, isMikrotik: false }),
    );
    socket.once("connect", () => {
      socket.write(
        `GET / HTTP/1.0\r\nHost: ${host}\r\nUser-Agent: Tenvik-Discovery\r\n\r\n`,
      );
    });
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const text = buffer.toString("utf8");
      const model = /modelName\s*=\s*['"]([^'"]+)['"]/.exec(text)?.[1] ?? null;
      const version =
        /RouterOS[_\s]?version\s*=\s*['"]([^'"]+)['"]/i.exec(text)?.[1] ?? null;
      const isMikrotik = /mikrotik|routeros/i.test(text);
      if (model || version || isMikrotik || buffer.length > 64 * 1024) {
        finish({ model, version, isMikrotik });
      }
    });
    socket.once("error", () =>
      finish({ model: null, version: null, isMikrotik: false }),
    );
    socket.once("close", () =>
      finish({ model: null, version: null, isMikrotik: false }),
    );
  });
}

/** The seam, so a sweep can be tested without a network. */
export interface DiscoveryProbe {
  tcp(host: string, port: number): Promise<boolean>;
  routerOs(host: string, port: number): Promise<boolean>;
  web(host: string, port: number): Promise<WebIdentity>;
}

export const realProbe: DiscoveryProbe = {
  tcp: (host, port) => probeTcp(host, port, 900),
  routerOs: (host, port) => probeRouterOsApi(host, port, 1200),
  web: (host, port) => probeWebIdentity(host, port, 1200),
};

/**
 * Run a pool of tasks, a few at a time.
 *
 * A sweep of a /24 is 254 addresses and five ports each. Opening all of
 * them at once would look like an attack and would drown the operator's own
 * equipment, so the pool is kept small.
 */
async function pool<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const item = items[index]!;
      index += 1;
      await worker(item);
    }
  });
  await Promise.all(runners);
}

/** Options for a sweep. */
export interface ScanOptions {
  probe?: DiscoveryProbe;
  /** How long the whole sweep may take. */
  timeoutMs?: number;
  /** How many addresses are tried at once. */
  concurrency?: number;
}

/**
 * Sweep a range for routers.
 *
 * Never throws for a network reason. A sweep that cannot reach anything
 * returns an empty list, because "nothing answered" is the answer.
 */
export async function scanNetwork(
  range: string,
  options: ScanOptions = {},
): Promise<DiscoveryResult> {
  const started = Date.now();
  const probe = options.probe ?? realProbe;
  const concurrency = options.concurrency ?? 48;

  const expanded = expandRange(range);
  if (!expanded) {
    return {
      range,
      hostsChecked: 0,
      openHosts: 0,
      reachableHosts: [],
      routers: [],
      durationMs: Date.now() - started,
    };
  }

  const found: DiscoveredRouter[] = [];
  const reachableHosts: string[] = [];
  let openHosts = 0;

  await pool(expanded.hosts, concurrency, async (host) => {
    const open = await Promise.all(
      SCANNED_PORTS.map((port) => probe.tcp(host, port)),
    );
    const openPorts = SCANNED_PORTS.filter((_, index) => open[index]);
    if (openPorts.length === 0) return;
    openHosts += 1;
    reachableHosts.push(host);

    // The API first: it is the strongest identification, and it is the port
    // the platform will actually use.
    let fingerprint: Fingerprint = "unknown";
    let model: string | null = null;
    let version: string | null = null;
    let apiPort = 8728;

    for (const port of openPorts) {
      if (port !== 8728 && port !== 8729) continue;
      if (await probe.routerOs(host, port)) {
        fingerprint = "routeros-api";
        apiPort = port;
        break;
      }
    }

    if (fingerprint === "unknown") {
      for (const port of openPorts) {
        if (port !== 80 && port !== 443) continue;
        const identity = await probe.web(host, port);
        if (identity.isMikrotik) {
          fingerprint = "mikrotik-web";
          model = identity.model;
          version = identity.version;
          break;
        }
      }
    }

    if (fingerprint === "unknown") return;

    // The model is worth one more probe when the API answered, because the
    // API does not give it up without a password but the web page does.
    if (!model) {
      for (const port of openPorts) {
        if (port !== 80 && port !== 443) continue;
        const identity = await probe.web(host, port);
        if (identity.isMikrotik) {
          model = identity.model;
          version = identity.version;
          break;
        }
      }
    }

    found.push({
      host,
      port: apiPort,
      model,
      version,
      identity: null,
      fingerprint,
      openPorts,
    });
  });

  found.sort((a, b) => a.host.localeCompare(b.host));

  return {
    range: expanded.range,
    hostsChecked: expanded.hosts.length,
    openHosts,
    reachableHosts: reachableHosts.sort((a, b) => a.localeCompare(b)),
    routers: found,
    durationMs: Date.now() - started,
  };
}
