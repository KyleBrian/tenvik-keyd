import assert from "node:assert/strict";
import test from "node:test";

import { RouterOsClient } from "./routeros";

test("installs a local RouterOS portal page and configures active hotspot profiles", async () => {
  const client = Object.create(RouterOsClient.prototype) as RouterOsClient;
  const commands: string[][] = [];
  let filePrints = 0;
  const gardenAdds: string[] = [];

  (client as unknown as { command: (words: string[]) => Promise<unknown[]> }).command =
    async (words) => {
      commands.push(words);
      if (words[0] === "/ip/hotspot/print") {
        return [{ name: "hotspot1", profile: "customer-profile", interface: "bridge1" }];
      }
      if (words[0] === "/ip/hotspot/profile/print") {
        return [
          {
            ".id": "*1",
            name: "customer-profile",
            "login-by": "trial",
            "add-mac-cookie": "no",
          },
        ];
      }
      if (words[0] === "/file/print") {
        filePrints += 1;
        return filePrints === 1
          ? [{ name: "flash", type: "directory" }]
          : [{ name: "flash", type: "directory" }];
      }
      return [];
    };

  (client as unknown as { listWalledGarden: () => Promise<unknown[]> }).listWalledGarden =
    async () => [];
  (client as unknown as { addWalledGarden: (host: string) => Promise<unknown> }).addWalledGarden =
    async (host) => {
      gardenAdds.push(host);
      return {};
    };
  (client as unknown as { listHotspotProfiles: () => Promise<unknown[]> }).listHotspotProfiles =
    async () => [
      {
        ".id": "*1",
        name: "customer-profile",
        "login-by": "trial",
        "add-mac-cookie": "no",
      },
    ];

  const changes = await client.configureHotspotPortal({
    portalUrl: "https://v0-tenvikisup.vercel.app/hotspot/demo",
    routerId: "router-id",
    walledGardenHosts: ["v0-tenvikisup.vercel.app", "api.safaricom.co.ke"],
  });

  assert.ok(changes.some((change) => change.step === "portal login page" && change.action === "created"));
  assert.deepEqual(gardenAdds, ["v0-tenvikisup.vercel.app", "api.safaricom.co.ke"]);
  assert.equal(commands.some((words) => words[0] === "/ip/hotspot/set"), false);
  assert.ok(commands.some((words) =>
    words[0] === "/file/add" &&
    words.some((word) => word.startsWith("=name=flash/tenvik-portal/login.html")) &&
    words.some((word) => word.includes("$(chap-challenge-esc)")),
  ));
  assert.ok(commands.some((words) =>
    words[0] === "/ip/hotspot/profile/set" &&
    words.includes("=html-directory-override=flash/tenvik-portal") &&
    words.includes("=login-by=trial,mac-cookie,cookie,http-chap"),
  ));
});