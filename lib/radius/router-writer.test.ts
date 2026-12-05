import assert from "node:assert/strict";
import test from "node:test";

import { writeAccount } from "./router-writer";
import type { RouterOsClient } from "@/lib/network/routeros";

function mockRouter(initial: Record<string, string> | null = null) {
  const commands: string[][] = [];
  let row = initial ? { ".id": "*7", disabled: "no", ...initial } : null;
  const client = {
    command: async (words: string[]) => {
      commands.push(words);
      if (words[0]?.endsWith("/print")) return row ? [{ ...row }] : [];
      if (words[0]?.endsWith("/add")) {
        row = { ".id": "*8", disabled: "no" };
        for (const word of words.slice(1)) {
          const split = word.indexOf("=");
          if (split > 0) {
            const value = word.slice(split + 1);
            const separator = value.indexOf("=");
            if (separator >= 0) row[value.slice(0, separator)] = value.slice(separator + 1);
          }
        }
      } else if (words[0]?.endsWith("/set")) {
        for (const word of words.slice(2)) {
          const split = word.indexOf("=");
          if (split > 0) {
            const value = word.slice(split + 1);
            const separator = value.indexOf("=");
            if (separator >= 0) row![value.slice(0, separator)] = value.slice(separator + 1);
          }
        }
      }
      return [];
    },
  };
  return { client: client as unknown as RouterOsClient, commands };
}

test("writing an active account updates its profile and verifies the resulting row", async () => {
  const { client, commands } = mockRouter({ name: "customer-104", profile: "old-profile" });

  const result = await writeAccount(client, {
    username: "customer-104",
    password: "new-secret",
    kind: "hotspot",
    profile: "weekly-10m",
    rateLimit: null,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(commands[1], [
    "/ip/hotspot/user/set",
    "=.id=*7",
    "=password=new-secret",
    "=profile=weekly-10m",
    "=limit-uptime=0s",
    "=limit-bytes-total=0",
    "=disabled=no",
  ]);
  assert.equal(commands.at(-1)?.[0], "/ip/hotspot/user/print");
  assert.match(result.detail, /verified/);
});

test("creating an account for a suspended subscription writes it disabled and verifies it", async () => {
  const { client, commands } = mockRouter();

  const result = await writeAccount(client, {
    username: "suspended-105",
    password: "secret",
    kind: "hotspot",
    profile: "weekly-10m",
    rateLimit: null,
    enabled: false,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(commands[1], [
    "/ip/hotspot/user/add",
    "=name=suspended-105",
    "=password=secret",
    "=profile=weekly-10m",
    "=limit-uptime=0s",
    "=limit-bytes-total=0",
    "=disabled=yes",
  ]);
  assert.match(result.detail, /verified/);
});

test("HotSpot local accounts receive cumulative time and hard traffic limits", async () => {
  const { client, commands } = mockRouter();

  const result = await writeAccount(client, {
    username: "voucher-106",
    password: "secret",
    kind: "hotspot",
    profile: "daily-5m",
    rateLimit: null,
    limitUptimeSeconds: 7200,
    limitBytesTotal: 2n * 1024n * 1024n * 1024n,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(commands[1], [
    "/ip/hotspot/user/add",
    "=name=voucher-106",
    "=password=secret",
    "=profile=daily-5m",
    "=limit-uptime=7200s",
    "=limit-bytes-total=2147483648",
  ]);
});

test("PPPoE accounts are not sent HotSpot-only limits", async () => {
  const { client, commands } = mockRouter();

  const result = await writeAccount(client, {
    username: "fiber-107",
    password: "secret",
    kind: "pppoe",
    profile: "fiber-20m",
    rateLimit: null,
    limitUptimeSeconds: 7200,
    limitBytesTotal: 2n * 1024n * 1024n * 1024n,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(commands[1], [
    "/ppp/secret/add",
    "=name=fiber-107",
    "=password=secret",
    "=profile=fiber-20m",
  ]);
});

test("a successful RouterOS write is not reported as applied when read-back disagrees", async () => {
  let prints = 0;
  const client = {
    command: async (words: string[]) => {
      if (words[0] === "/ppp/secret/print") {
        prints++;
        return prints === 1 ? [] : [{ ".id": "*9", name: "fiber-108", profile: "wrong-profile", disabled: "no" }];
      }
      return [];
    },
  } as unknown as RouterOsClient;

  const result = await writeAccount(client, {
    username: "fiber-108",
    password: "secret",
    kind: "pppoe",
    profile: "fiber-20m",
    rateLimit: null,
  });

  assert.equal(result.ok, false);
  assert.match(result.reason ?? "", /read-back/);
});
