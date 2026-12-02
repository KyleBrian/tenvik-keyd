import assert from "node:assert/strict";
import test from "node:test";
import { scanNetwork } from "./discover";

test("scan results retain responding non-MikroTik hosts", async () => {
  const result = await scanNetwork("192.168.1.1-3", {
    concurrency: 2,
    probe: {
      tcp: async (host, port) =>
        (host === "192.168.1.2" && port === 80) ||
        (host === "192.168.1.3" && port === 443),
      routerOs: async () => false,
      web: async (host) => ({
        isMikrotik: host === "192.168.1.3",
        model: host === "192.168.1.3" ? "hAP ax2" : null,
        version: null,
      }),
    },
  });

  assert.deepEqual(result.reachableHosts, ["192.168.1.2", "192.168.1.3"]);
  assert.deepEqual(result.routers.map((router) => router.host), ["192.168.1.3"]);
  assert.equal(result.openHosts, 2);
});
