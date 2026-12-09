import assert from "node:assert/strict";
import test from "node:test";

import { RouterOsClient } from "./routeros";

/**
 * The live hotspot setup writes to a real router, so the parts that can go
 * wrong without a router are checked here: a refusal must not write
 * anything, and a successful run must build the four rows in order.
 */

function fakeClient(overrides: {
  interfaces: Array<Record<string, string>>;
  hotspotServers?: Array<Record<string, string>>;
  existing?: {
    addresses?: Array<Record<string, string>>;
    pools?: Array<Record<string, string>>;
    profiles?: Array<Record<string, string>>;
    dhcpServers?: Array<Record<string, string>>;
    dhcpNetworks?: Array<Record<string, string>>;
  };
}) {
  const client = Object.create(RouterOsClient.prototype) as RouterOsClient;
  const commands: string[][] = [];
  let serverAdded = false;

  (client as unknown as { command: (words: string[]) => Promise<unknown[]> }).command =
    async (words) => {
      commands.push(words);
      switch (words[0]) {
        case "/interface/print":
          return overrides.interfaces;
        case "/ip/address/print":
          return overrides.existing?.addresses ?? [];
        case "/ip/pool/print":
          return overrides.existing?.pools ?? [];
        case "/ip/dhcp-server/print":
          return overrides.existing?.dhcpServers ?? [];
        case "/ip/dhcp-server/network/print":
          return overrides.existing?.dhcpNetworks ?? [];
        case "/ip/hotspot/profile/print":
        case "/ip/hotspot/user/profile/print":
          return overrides.existing?.profiles ?? [];
        case "/ip/hotspot/print":
          return serverAdded ? [{ name: "tenvik-hotspot", interface: "bridge-hotspot" }] : (overrides.hotspotServers ?? []);
        case "/ip/hotspot/add":
          serverAdded = true;
          return [{ ret: "*9" }];
        default:
          return [];
      }
    };

  return { client, commands };
}

const options = {
  serverName: "tenvik-hotspot",
  interfaceName: "bridge-hotspot",
  addressCidr: "10.20.0.1/24",
  poolName: "tenvik-hotspot-pool",
  poolRange: "10.20.0.10-10.20.0.254",
  profileName: "tenvik-hotspot",
  useRadius: true,
};

test("refuses an interface the router does not have, and writes nothing", async () => {
  const { client, commands } = fakeClient({ interfaces: [] });

  const changes = await client.ensureHotspotServer(options);

  assert.equal(changes.length, 1);
  assert.equal(changes[0]!.action, "failed");
  assert.equal(commands.some((words) => words[0].endsWith("/add")), false);
});

test("refuses a customer range outside the gateway subnet", async () => {
  const { client, commands } = fakeClient({
    interfaces: [{ name: "bridge-hotspot", type: "bridge", running: "true" }],
  });

  const changes = await client.ensureHotspotServer({
    ...options,
    poolRange: "10.99.0.10-10.99.0.254",
  });

  assert.equal(changes[0]!.action, "failed");
  assert.equal(commands.some((words) => words[0].endsWith("/add")), false);
});

test("creates the address, pool, profile and server, then reads the server back", async () => {
  const { client, commands } = fakeClient({
    interfaces: [{ name: "bridge-hotspot", type: "bridge", running: "true" }],
  });

  const changes = await client.ensureHotspotServer(options);

  assert.ok(changes.every((change) => change.action !== "failed"), JSON.stringify(changes));
  assert.ok(commands.some((words) => words[0] === "/ip/address/add" && words.includes("=address=10.20.0.1/24")));
  assert.ok(commands.some((words) => words[0] === "/ip/pool/add" && words.includes("=ranges=10.20.0.10-10.20.0.254")));
  assert.ok(commands.some((words) => words[0] === "/ip/hotspot/profile/add" && words.includes("=use-radius=yes")));
  assert.ok(
    commands.some(
      (words) =>
        words[0] === "/ip/hotspot/add" &&
        words.includes("=interface=bridge-hotspot") &&
        words.includes("=profile=tenvik-hotspot"),
    ),
  );
  assert.ok(changes.some((change) => change.step === "read back" && change.detail === "tenvik-hotspot is enabled"));
});

test("a second run changes nothing", async () => {
  const { client, commands } = fakeClient({
    interfaces: [{ name: "bridge-hotspot", type: "bridge", running: "true" }],
    hotspotServers: [{ name: "tenvik-hotspot", interface: "bridge-hotspot", profile: "tenvik-hotspot" }],
    existing: {
      addresses: [{ ".id": "*1", address: "10.20.0.1/24", interface: "bridge-hotspot" }],
      pools: [{ ".id": "*2", name: "tenvik-hotspot-pool", ranges: "10.20.0.10-10.20.0.254" }],
      profiles: [{ ".id": "*3", name: "tenvik-hotspot" }],
      dhcpServers: [{ ".id": "*4", name: "tenvik-hotspot-dhcp", interface: "bridge-hotspot", "address-pool": "tenvik-hotspot-pool" }],
      dhcpNetworks: [{ ".id": "*5", address: "10.20.0.0/24" }],
    },
  });

  const changes = await client.ensureHotspotServer(options);

  assert.ok(changes.every((change) => change.action === "unchanged"), JSON.stringify(changes));
  assert.equal(commands.some((words) => words[0].endsWith("/add")), false);
});
