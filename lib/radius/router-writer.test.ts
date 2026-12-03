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
    "=disabled=yes",
  ]);
});
