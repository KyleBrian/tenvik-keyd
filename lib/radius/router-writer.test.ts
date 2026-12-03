import assert from "node:assert/strict";
import test from "node:test";

import { writeAccount } from "./router-writer";
import type { RouterOsClient } from "@/lib/network/routeros";

test("writing an active account updates its profile and re-enables it", async () => {
  const commands: string[][] = [];
  const client = {
    command: async (words: string[]) => {
      commands.push(words);
      if (words[0] === "/ip/hotspot/user/print") {
        return [{ name: "customer-104", ".id": "*7" }];
      }
      return [];
    },
  } as unknown as RouterOsClient;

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
});


test("creating an account for a suspended subscription writes it disabled", async () => {
  const commands: string[][] = [];
  const client = {
    command: async (words: string[]) => {
      commands.push(words);
      if (words[0] === "/ip/hotspot/user/print") return [];
      return [];
    },
  } as unknown as RouterOsClient;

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
});


test("HotSpot local accounts receive cumulative time and hard traffic limits", async () => {
  const commands: string[][] = [];
  const client = {
    command: async (words: string[]) => {
      commands.push(words);
      if (words[0] === "/ip/hotspot/user/print") return [];
      return [];
    },
  } as unknown as RouterOsClient;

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
  const commands: string[][] = [];
  const client = {
    command: async (words: string[]) => {
      commands.push(words);
      if (words[0] === "/ppp/secret/print") return [];
      return [];
    },
  } as unknown as RouterOsClient;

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
