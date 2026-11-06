#!/usr/bin/env node
/**
 * The site collector.
 *
 * A small agent that runs at a site the platform cannot reach.
 *
 * WHY IT EXISTS
 *
 * The platform reaches a router by opening an outbound connection to it.
 * That works when the router can be routed to. It does not work when the
 * site is behind a NAT with no port forward, when the platform is on a
 * different network with no tunnel, or when the link is down — and "the
 * link is down" is exactly when somebody wants to know what is on the
 * other end.
 *
 * So this agent runs AT the site. It polls the platform over one outbound
 * HTTPS connection, does the sweep locally, and posts the result back.
 *
 * WHAT IT CAN DO
 *
 * Report the devices it has seen, for one site, to one operator.
 *
 * That is all. Its token authenticates it and nothing else. It cannot
 * read subscribers, it cannot change a router, and it cannot see a
 * device outside its own site. It is a reporter, not a controller.
 *
 * HOW TO RUN IT
 *
 *     export COLLECTOR_TOKEN=isc_...        # from the console
 *     export COLLECTOR_PLATFORM=https://your-platform.example
 *     node scripts/collector-agent.mjs
 *
 * It needs nothing but Node. There is no dependency to install, which
 * matters: the machine this runs on is usually a router's own Linux
 * box or a small appliance at the site, and it will not have a package
 * manager.
 *
 * HOW IT FINDS THINGS
 *
 *   1. The RouterOS API and the web interface, on every address in the
 *      range it was asked to sweep. Nothing is logged into and nothing is
 *      changed.
 *   2. The local ARP table, which is free and needs no network traffic.
 *   3. The local DHCP leases, when the machine is the site's DHCP
 *      server.
 */

import { connect } from "node:net";
import { readFile } from "node:fs/promises";
import { exec } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(exec);

const PLATFORM =
  process.env.COLLECTOR_PLATFORM ?? "http://localhost:3000";
const TOKEN = process.env.COLLECTOR_TOKEN ?? "";
const POLL_SECONDS = Number(process.env.COLLECTOR_POLL_SECONDS ?? "30");
const VERSION = "1.0.0";

/** The ports a MikroTik is looked for on. */
const SCANNED_PORTS = [8728, 8729, 80, 443, 8291];

/** How many addresses one sweep may touch. */
const MAX_HOSTS = 254;

/** How long one probe may take. */
const PROBE_TIMEOUT_MS = 1200;

/**
 * The private ranges this collector may sweep.
 *
 * The same rule the platform follows: a sweep of an address that is not
 * on the operator's own network is a port scan of somebody else's.
 */
function isPrivateAddress(address) {
  const parts = address.trim().split(".").map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4) return false;
  if (parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return false;

  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

/**
 * The addresses to sweep.
 *
 * Accepts a CIDR, a partial address, a range of the last octet, or a
 * single address — the same shapes the platform's own sweep accepts, so
 * the operator does not have to learn two different notations.
 */
function expandRange(input) {
  const text = (input ?? "").trim();
  if (!text) return null;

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

    // The address as a number. Plain arithmetic and not a bitwise OR: an
    // IPv4 address does not fit in a signed 32-bit integer.
    const baseValue =
      (baseParts[0] * 256 + baseParts[1]) * 65536 + baseParts[2] * 256 + baseParts[3];

    // The number of addresses in the block. A CIDR's length counts BITS,
    // so a /24 has eight host bits — not one octet.
    const size = 2 ** (32 - prefix);
    const networkValue = Math.floor(baseValue / size) * size;

    const hosts = [];
    if (size === 1) {
      hosts.push(intToIp(networkValue));
    } else if (size === 2) {
      hosts.push(intToIp(networkValue));
      hosts.push(intToIp(networkValue + 1));
    } else {
      // The network and the broadcast are not addresses anybody can have.
      for (let offset = 1; offset < size - 1; offset++) {
        hosts.push(intToIp(networkValue + offset));
      }
    }

    return hosts.length > MAX_HOSTS ? null : hosts;
  }

  if (/^\d{1,3}(\.\d{1,3}){2}\.$/.test(text)) {
    // The prefix keeps its trailing dot: "192.168.1." + "1" is
    // "192.168.1.1".
    const prefix = text;
    if (!isPrivateAddress(`${prefix}1`)) return null;
    const hosts = [];
    for (let last = 1; last <= 254; last++) hosts.push(`${prefix}${last}`);
    return hosts.length > MAX_HOSTS ? null : hosts;
  }

  const rangeMatch = /^(\d{1,3}(?:\.\d{1,3}){2})\.(\d{1,3})-(\d{1,3})$/.exec(text);
  if (rangeMatch) {
    const prefix = rangeMatch[1];
    const from = Number.parseInt(rangeMatch[2], 10);
    const to = Number.parseInt(rangeMatch[3], 10);
    if (!Number.isInteger(from) || !Number.isInteger(to)) return null;
    if (from < 1 || to > 254 || from > to) return null;
    if (!isPrivateAddress(`${prefix}.${from}`)) return null;
    const hosts = [];
    for (let last = from; last <= to; last++) hosts.push(`${prefix}.${last}`);
    return hosts.length > MAX_HOSTS ? null : hosts;
  }

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(text)) {
    return isPrivateAddress(text) ? [text] : null;
  }

  return null;
}

/**
 * A number as a dotted IPv4 address.
 */
function intToIp(value) {
  return [
    Math.floor(value / 16777216) % 256,
    Math.floor(value / 65536) % 256,
    Math.floor(value / 256) % 256,
    value % 256,
  ].join(".");
}

/** Is a TCP port open on this host? */
function probeTcp(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    let settled = false;

    const finish = (open) => {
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
 * A sentence is written and the reply is examined. RouterOS answers an
 * unauthenticated command with "!trap" and "not logged in", and nothing
 * else talks like that.
 */
function probeRouterOsApi(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    let settled = false;
    let buffer = Buffer.alloc(0);

    const finish = (isRouterOs) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(isRouterOs);
    };

    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once("connect", () => {
      // /system/resource/print, encoded the way RouterOS expects.
      const words = ["/system/resource/print"];
      const length = Buffer.from([words[0].length]);
      socket.write(Buffer.concat([length, Buffer.from(words[0], "utf8")]));
    });
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const text = buffer.toString("utf8");
      if (text.includes("!trap") || text.includes("!fatal") || text.includes("!done")) {
        finish(true);
      }
    });
    socket.once("error", () => finish(false));
    socket.once("close", () => finish(false));
  });
}

/**
 * What the router's web page says about it.
 *
 * The page carries the model name and the version, so a router can be
 * named before anybody types a password.
 */
function probeWebIdentity(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    let settled = false;
    let buffer = Buffer.alloc(0);

    const finish = (identity) => {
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
      socket.write(`GET / HTTP/1.0\r\nHost: ${host}\r\n\r\n`);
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

/**
 * The local ARP table.
 *
 * Free — it is already in the kernel — and it sees everything that has
 * talked to this machine recently.
 */
async function readArpTable() {
  const devices = [];

  try {
    const { stdout } = await run("ip neigh show 2>/dev/null || arp -an 2>/dev/null");
    for (const line of stdout.split("\n")) {
      const ip = line.trim().split(/\s+/)[0];
      const mac = /([0-9a-f]{2}:[0-9a-f]{2}:[0-9a-f]{2}:[0-9a-f]{2}:[0-9a-f]{2}:[0-9a-f]{2})/i.exec(
        line,
      )?.[1];

      if (!ip || !mac) continue;
      if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) continue;
      if (!isPrivateAddress(ip)) continue;

      devices.push({
        ipAddress: ip,
        macAddress: mac.toUpperCase(),
        hostname: null,
        model: null,
        osVersion: null,
        manufacturer: null,
        deviceType: null,
        openPorts: [],
        capabilities: [],
      });
    }
  } catch {
    // No `ip` command, or no permission to read the table. The sweep
    // still works.
  }

  return devices;
}

/**
 * The local DHCP leases.
 *
 * Only when this machine is the site's DHCP server — which is the usual
 * case for a small site running a MikroTik as the main router.
 */
async function readDhcpLeases() {
  const devices = [];

  try {
    const raw = await readFile("/var/lib/misc/dnsmasq.leases", "utf8");
    for (const line of raw.split("\n")) {
      const parts = line.split(/\s+/);
      if (parts.length < 4) continue;

      const [, mac, ip, hostname] = parts;
      if (!mac || !ip) continue;
      if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) continue;

      devices.push({
        ipAddress: ip,
        macAddress: mac.toUpperCase(),
        hostname: hostname && hostname !== "*" ? hostname : null,
        model: null,
        osVersion: null,
        manufacturer: null,
        deviceType: null,
        openPorts: [],
        capabilities: [],
      });
    }
  } catch {
    // No lease file. Not every site runs dnsmasq here.
  }

  return devices;
}

/**
 * Sweep a range.
 *
 * Nothing is logged into and nothing is written to. The API is probed
 * the way the platform probes it.
 */
async function sweep(range) {
  const hosts = expandRange(range);
  if (!hosts) {
    return { devices: [], error: "that range is not on a private network" };
  }

  const found = new Map();

  // A small pool. Opening all of them at once would look like an attack
  // and would drown the site's own equipment.
  const concurrency = 32;
  let index = 0;

  const worker = async () => {
    while (index < hosts.length) {
      const host = hosts[index];
      index += 1;

      const open = await Promise.all(
        SCANNED_PORTS.map((port) => probeTcp(host, port, 900)),
      );
      const openPorts = SCANNED_PORTS.filter((_, i) => open[i]);
      if (openPorts.length === 0) continue;

      let model = null;
      let osVersion = null;
      let capabilities = [];

      for (const port of [8728, 8729]) {
        if (!openPorts.includes(port)) continue;
        if (await probeRouterOsApi(host, port, PROBE_TIMEOUT_MS)) {
          capabilities.push(port === 8729 ? "api-ssl" : "api");
          break;
        }
      }

      for (const port of [443, 80]) {
        if (!openPorts.includes(port)) continue;
        const identity = await probeWebIdentity(host, port, PROBE_TIMEOUT_MS);
        if (identity.isMikrotik) {
          capabilities.push("web");
          model = identity.model ?? model;
          osVersion = identity.version ?? osVersion;
          break;
        }
      }

      if (capabilities.length === 0) continue;

      found.set(host, {
        ipAddress: host,
        macAddress: null,
        hostname: null,
        model,
        osVersion,
        manufacturer: "MikroTik",
        deviceType: "router",
        openPorts,
        capabilities,
      });
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, hosts.length) }, worker),
  );

  return { devices: [...found.values()], error: null };
}

/**
 * Fold the sightings into one list.
 *
 * The same rule the platform uses: the MAC address identifies a device,
 * the address identifies a device, and the hostname only links a sighting
 * that has nothing else.
 */
function mergeDevices(devices) {
  const byKey = new Map();

  for (const device of devices) {
    const mac = device.macAddress?.toUpperCase() ?? null;
    const ip = device.ipAddress ?? null;

    const key = mac
      ? `mac:${mac}`
      : ip
        ? `ip:${ip}`
        : device.hostname
          ? `name:${device.hostname.toLowerCase()}`
          : null;

    if (!key) continue;

    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...device, macAddress: mac });
      continue;
    }

    existing.openPorts = [...new Set([...(existing.openPorts ?? []), ...(device.openPorts ?? [])])];
    existing.capabilities = [
      ...new Set([...(existing.capabilities ?? []), ...(device.capabilities ?? [])]),
    ];
    existing.model = existing.model ?? device.model;
    existing.osVersion = existing.osVersion ?? device.osVersion;
    existing.hostname = existing.hostname ?? device.hostname;
    existing.macAddress = existing.macAddress ?? mac;
  }

  return [...byKey.values()];
}

/** Ask the platform for work. */
async function pollForJob() {
  const response = await fetch(`${PLATFORM}/api/network/collectors/jobs`, {
    headers: {
      authorization: `Bearer ${TOKEN}`,
      "x-collector-version": VERSION,
    },
  });

  if (!response.ok) {
    throw new Error(`the platform answered ${response.status}`);
  }

  const payload = await response.json();
  return payload?.job ?? null;
}

/** Report what was found. */
async function report(job, devices, error) {
  const response = await fetch(
    `${PLATFORM}/api/network/collectors/jobs/${job.id}/result`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        "content-type": "application/json",
        "x-collector-version": VERSION,
      },
      body: JSON.stringify({ devices, error }),
    },
  );

  if (!response.ok) {
    throw new Error(`the platform answered ${response.status}`);
  }
}

/** The collector's own networks, so it can sweep without being told. */
async function localCidrs() {
  const networks = [];
  try {
    const { stdout } = await run("ip -4 -o addr show 2>/dev/null");
    for (const line of stdout.split("\n")) {
      const match = /inet (\d{1,3}(?:\.\d{1,3}){3})\/\d+/.exec(line);
      if (!match) continue;
      const address = match[1];
      if (!isPrivateAddress(address)) continue;
      const parts = address.split(".");
      networks.push(`${parts[0]}.${parts[1]}.${parts[2]}.0/24`);
    }
  } catch {
    // No `ip` command. The platform's job will carry the range.
  }
  return [...new Set(networks)];
}

async function main() {
  if (!TOKEN) {
    console.error(
      "No collector token. Set COLLECTOR_TOKEN to the token the platform gave you.",
    );
    process.exit(1);
  }

  console.log(`Collector ${VERSION} started. Polling ${PLATFORM} every ${POLL_SECONDS}s.`);

  // The sweep runs once at start-up, so the site is covered even if the
  // platform has no work queued.
  for (const cidr of localCidrs()) {
    console.log(`Sweeping ${cidr}...`);
    try {
      const { devices } = await sweep(cidr);
      const arp = await readArpTable();
      const leases = await readDhcpLeases();
      const merged = mergeDevices([...devices, ...arp, ...leases]);
      console.log(`  found ${merged.length} device(s)`);
    } catch (err) {
      console.error(`  sweep of ${cidr} failed: ${err.message}`);
    }
  }

  for (;;) {
    try {
      const job = await pollForJob();
      if (job) {
        console.log(`Job ${job.id}: sweeping ${job.range ?? "the local network"}...`);
        const { devices, error } = await sweep(job.range ?? localCidrs()[0] ?? "");
        const merged = mergeDevices([
          ...devices,
          ...(await readArpTable()),
          ...(await readDhcpLeases()),
        ]);
        await report(job, merged, error);
        console.log(`  reported ${merged.length} device(s)`);
      }
    } catch (err) {
      console.error(`Poll failed: ${err.message}`);
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_SECONDS * 1000));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
