/**
 * Wire-level tests for the discovery collectors.
 *
 * WHY THIS FILE TALKS TO A SOCKET
 *
 * The collectors read a MikroTik. Reading it means speaking RouterOS to
 * it, and the interesting part of that is not "which command did we
 * send" but "what did the router's reply actually mean".
 *
 * So this file starts a RouterOS that speaks the real protocol over a
 * real TCP socket, points the collectors at it, and checks what came
 * back. The router is written from the protocol description rather than
 * from the client, so a mistake in the client cannot hide by being
 * mirrored in the test double.
 *
 * THE SCENARIO
 *
 * One MikroTik at a branch office, with three things around it:
 *
 *   - another MikroTik, seen by MNDP, with a model and a version
 *   - a switch, seen by LLDP, with a name and a description
 *   - a laptop, seen by DHCP and by the ARP table, with a hostname
 *
 * All three must come back as devices, and the laptop — seen twice — must
 * come back once.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server, type Socket } from "node:net";
import { RouterOsClient } from "../routeros";
import {
  collectArpTable,
  collectDhcpLeases,
  collectRouterInterfaces,
  collectRouterNeighbors,
} from "./collectors";
import { mergeObservations } from "./identity";

// ---------------------------------------------------------------------------
// A RouterOS, written from the protocol
// ---------------------------------------------------------------------------

function encodeWord(text: string): Buffer {
  const body = Buffer.from(text, "utf8");
  const len = body.length;
  let prefix: Buffer;
  if (len < 0x80) {
    prefix = Buffer.from([len]);
  } else if (len < 0x4000) {
    prefix = Buffer.from([0x80 | (len >> 8), len & 0xff]);
  } else {
    prefix = Buffer.from([
      0xc0 | (len >> 16),
      (len >> 8) & 0xff,
      len & 0xff,
    ]);
  }
  return Buffer.concat([prefix, body]);
}

function encodeSentence(words: string[]): Buffer {
  return Buffer.concat([...words.map(encodeWord), Buffer.from([0x00])]);
}

function decodeSentence(buf: Buffer): { words: string[]; size: number } | null {
  const words: string[] = [];
  let offset = 0;

  while (offset < buf.length) {
    const first = buf[offset]!;
    let len: number;
    let size: number;

    if ((first & 0x80) === 0x00) {
      len = first;
      size = 1;
    } else if ((first & 0xc0) === 0x80) {
      if (buf.length < offset + 2) return null;
      len = ((first & 0x3f) << 8) + buf[offset + 1]!;
      size = 2;
    } else {
      if (buf.length < offset + 3) return null;
      len = ((first & 0x1f) << 16) + (buf[offset + 1]! << 8) + buf[offset + 2]!;
      size = 3;
    }

    if (buf.length < offset + size + len) return null;
    words.push(buf.subarray(offset + size, offset + size + len).toString("utf8"));
    offset += size + len;

    if (len === 0) return { words, size: offset };
  }

  return null;
}

/** What the fake router answers each command with. */
const REPLIES: Record<string, string[][]> = {
  "/ip/neighbor/print": [
    // A MikroTik seen by MNDP.
    [
      "=interface=ether2",
      "=ip-address=10.0.0.2",
      "=mac-address=D4:CA:6D:AA:BB:CC",
      "=identity=branch-core",
      "=platform=MikroTik",
      "=board=CCR2004-1G-12S+2XS",
      "=version=7.14.3",
      "=unmanaged=no",
    ],
    // A switch seen by LLDP, with no MAC address at all.
    [
      "=interface=ether3",
      "=ip-address=10.0.0.3",
      "=identity=core-sw",
      "=system-description=Cisco IOS Software, C2960 Software",
      "=system-type=Cisco IOS Software",
    ],
  ],
  "/ip/dhcp-server/lease/print": [
    [
      "=address=10.0.0.50",
      "=mac-address=8C:85:90:11:22:33",
      "=host-name=laptop-jo",
      "=server=dhcp-main",
      "=status=bound",
    ],
  ],
  "/ip/arp/print": [
    [
      "=address=10.0.0.50",
      "=mac-address=8C:85:90:11:22:33",
      "=interface=ether2",
      "=complete=yes",
      "=dynamic=yes",
    ],
    // An incomplete entry: the router has heard of the address but never
    // spoken to it, so there is no MAC address behind it.
    ["=address=10.0.0.99", "=interface=ether2", "=complete=no"],
  ],
  "/ip/address/print": [
    ["=address=10.0.0.1", "=interface=ether1", "=network=10.0.0.0/24"],
  ],
  "/interface/print": [
    [
      "=name=ether1",
      "=type=ether",
      "=running=true",
      "=mac-address=48:A9:8A:00:00:01",
      "=arp=enabled",
    ],
    ["=name=api", "=type=api", "=running=true", "=mac-address=00:00:00:00:00:00"],
    ["=name=www-ssl", "=type=www-ssl", "=running=true"],
    ["=name=ether2", "=type=ether", "=running=true", "=mac-address=48:A9:8A:00:00:02"],
  ],
};

let server: Server;
let port: number;
const sockets = new Set<Socket>();

beforeAll(async () => {
  server = createServer((socket) => {
    sockets.add(socket);
    let buffer = Buffer.alloc(0);

    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);

      for (;;) {
        const sentence = decodeSentence(buffer);
        if (!sentence) break;
        buffer = buffer.subarray(sentence.size);

        const command = sentence.words[0] ?? "";
        const words = sentence.words;

        if (command === "/login") {
          socket.write(encodeSentence(["!done"]));
          continue;
        }

        const rows = REPLIES[command];
        if (!rows) {
          socket.write(
            encodeSentence(["!trap", "=message=no such command"]),
          );
          continue;
        }

        for (const row of rows) {
          socket.write(encodeSentence(["!re", ...row]));
        }
        socket.write(encodeSentence(["!done"]));
        void words;
      }
    });

    socket.on("error", () => {
      // The client closes sockets. Nothing to do.
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  port = typeof address === "object" && address ? address.port : 0;
});

afterAll(async () => {
  for (const socket of sockets) socket.destroy();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** A client connected to the fake router. */
function client(): RouterOsClient {
  return new RouterOsClient({
    host: "127.0.0.1",
    port,
    username: "admin",
    password: "admin",
    timeoutMs: 5000,
  });
}

describe("reading a router's neighbour table", () => {
  it("finds the MikroTik and the switch", async () => {
    const router = client();
    try {
      await router.login();
      const outcome = await collectRouterNeighbors(router);

      expect(outcome.ok).toBe(true);
      expect(outcome.observations).toHaveLength(2);

      const mikrotik = outcome.observations.find(
        (o) => o.macAddress === "D4:CA:6D:AA:BB:CC",
      );
      expect(mikrotik).toBeDefined();
      expect(mikrotik!.ipAddress).toBe("10.0.0.2");
      expect(mikrotik!.hostname).toBe("branch-core");
      expect(mikrotik!.manufacturer).toBe("MikroTik");
      expect(mikrotik!.model).toBe("CCR2004-1G-12S+2XS");
      expect(mikrotik!.osVersion).toBe("7.14.3");

      const theSwitch = outcome.observations.find((o) => o.hostname === "core-sw");
      expect(theSwitch).toBeDefined();
      expect(theSwitch!.ipAddress).toBe("10.0.0.3");
      expect(theSwitch!.macAddress).toBeNull();
      expect(theSwitch!.model).toContain("C2960");
    } finally {
      router.close();
    }
  });

  it("reports a router that will not answer rather than throwing", async () => {
    const router = new RouterOsClient({
      host: "127.0.0.1",
      port: 1,
      username: "admin",
      password: "admin",
      timeoutMs: 800,
    });

    const outcome = await collectRouterNeighbors(router);

    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBeTruthy();
    expect(outcome.observations).toHaveLength(0);
    router.close();
  });
});

describe("reading a router's DHCP leases", () => {
  it("finds the client and its hostname", async () => {
    const router = client();
    try {
      await router.login();
      const outcome = await collectDhcpLeases(router);

      expect(outcome.ok).toBe(true);
      expect(outcome.observations).toHaveLength(1);
      expect(outcome.observations[0]!.ipAddress).toBe("10.0.0.50");
      expect(outcome.observations[0]!.macAddress).toBe("8C:85:90:11:22:33");
      expect(outcome.observations[0]!.hostname).toBe("laptop-jo");
    } finally {
      router.close();
    }
  });
});

describe("reading a router's ARP table", () => {
  it("finds the device and leaves out the incomplete entry", async () => {
    const router = client();
    try {
      await router.login();
      const outcome = await collectArpTable(router);

      expect(outcome.ok).toBe(true);
      // The entry the router has never spoken to has no MAC address
      // behind it, and there is nothing to record about it.
      expect(outcome.observations).toHaveLength(1);
      expect(outcome.observations[0]!.macAddress).toBe("8C:85:90:11:22:33");
      expect(outcome.observations[0]!.ipAddress).toBe("10.0.0.50");
    } finally {
      router.close();
    }
  });
});

describe("reading a router's own interfaces", () => {
  it("reports the management services it is running", async () => {
    const router = client();
    try {
      await router.login();
      const outcome = await collectRouterInterfaces(router);

      expect(outcome.ok).toBe(true);
      expect(outcome.observations).toHaveLength(1);
      expect(outcome.observations[0]!.ipAddress).toBe("10.0.0.1");
      expect(outcome.observations[0]!.capabilities).toContain("api");
      expect(outcome.observations[0]!.capabilities).toContain("web");
      expect(outcome.observations[0]!.openPorts).toContain(8728);
      expect(outcome.observations[0]!.openPorts).toContain(443);
    } finally {
      router.close();
    }
  });
});

describe("the whole picture", () => {
  it("folds the four mechanisms into three devices", async () => {
    const router = client();
    try {
      await router.login();

      const [neighbors, leases, arp] = await Promise.all([
        collectRouterNeighbors(router),
        collectDhcpLeases(router),
        collectArpTable(router),
      ]);

      const merged = mergeObservations([
        ...neighbors.observations,
        ...leases.observations,
        ...arp.observations,
      ]);

      // The MikroTik, the switch, and the laptop — which the DHCP server
      // and the ARP table both saw, and which is therefore ONE device.
      expect(merged).toHaveLength(3);

      const laptop = merged.find(
        (d) => d.macAddress === "8C:85:90:11:22:33",
      );
      expect(laptop).toBeDefined();
      expect(laptop!.hostname).toBe("laptop-jo");
      expect(laptop!.sources.sort()).toEqual(["arp", "dhcp"]);

      const mikrotik = merged.find((d) => d.model === "CCR2004-1G-12S+2XS");
      expect(mikrotik).toBeDefined();
      expect(mikrotik!.identityKey).toBe("mac:D4:CA:6D:AA:BB:CC");

      const theSwitch = merged.find((d) => d.hostname === "core-sw");
      expect(theSwitch).toBeDefined();
      expect(theSwitch!.identityKey).toBe("ip:10.0.0.3");
    } finally {
      router.close();
    }
  });
});
