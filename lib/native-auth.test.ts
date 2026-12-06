import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  exchangeNativeHandoffWith,
  validNativeState,
  validPkceChallenge,
} from "./native-auth";
import type { TenantClient } from "./db";
import { parseNativeIntentCookie } from "./native-auth-intent";

const code = "C".repeat(43);
const verifier = "V".repeat(43);
const state = "S".repeat(43);
const identityId = "identity-1";
const tenantId = "tenant-1";
const staffUserId = "staff-1";
const challenge = createHash("sha256").update(verifier).digest("base64url");

function createFixture(options: {
  expiresAt?: Date;
  membershipStatus?: string;
  tenantStatus?: string;
  staffActive?: boolean;
} = {}) {
  let usedAt: Date | null = null;
  let revokedAt: Date | null = null;
  let sessionData: Record<string, unknown> | null = null;
  const contexts: string[] = [];
  const payload = JSON.stringify({
    challenge,
    state,
    platform: "android",
    tenantId,
    staffUserId,
  });

  const tx = {
    identityToken: {
      async findFirst() {
        if (usedAt || revokedAt || (options.expiresAt ?? new Date(Date.now() + 60_000)).getTime() <= Date.now()) {
          return null;
        }
        return { id: "handoff-1", identityId, payload };
      },
      async updateMany(args: { data: { usedAt: Date } }) {
        if (usedAt || revokedAt) return { count: 0 };
        usedAt = args.data.usedAt;
        return { count: 1 };
      },
    },
    async $queryRaw(_strings: TemplateStringsArray, ...values: unknown[]) {
      contexts.push(String(values[0]));
      return [];
    },
    staffUser: {
      async findFirst() {
        return options.staffActive === false ? null : { id: staffUserId };
      },
    },
    tenantMembership: {
      async findUnique() {
        return { status: options.membershipStatus ?? "active" };
      },
    },
    tenant: {
      async findUnique() {
        return { status: options.tenantStatus ?? "active" };
      },
    },
    session: {
      async create(args: { data: Record<string, unknown> }) {
        sessionData = args.data;
        return args.data;
      },
    },
  };

  const runWithToken = async <T>(hash: string, callback: (client: TenantClient) => Promise<T>) => {
    assert.equal(hash, createHash("sha256").update(code).digest("hex"));
    return callback(tx as unknown as TenantClient);
  };

  return {
    runWithToken,
    contexts,
    get used() { return usedAt !== null; },
    get sessionData() { return sessionData; },
  };
}

function exchangeInput(overrides: Partial<{
  code: string;
  verifier: string;
  state: string;
}> = {}) {
  return {
    code,
    verifier,
    state,
    userAgent: "Tenvik Android",
    ipAddress: "192.0.2.10",
    ...overrides,
  };
}

test("accepts a SHA-256 base64url PKCE challenge", () => {
  assert.equal(validPkceChallenge("A".repeat(43)), true);
  assert.equal(validPkceChallenge("A".repeat(42)), false);
  assert.equal(validPkceChallenge("A".repeat(44)), false);
  assert.equal(validPkceChallenge("A".repeat(42) + "="), false);
});

test("accepts independently generated native state values", () => {
  assert.equal(validNativeState("A".repeat(32)), true);
  assert.equal(validNativeState("A".repeat(128)), true);
  assert.equal(validNativeState("A".repeat(31)), false);
  assert.equal(validNativeState("A".repeat(129)), false);
  assert.equal(validNativeState("A".repeat(42) + "!"), false);
});

test("rejects a wrong PKCE verifier without consuming the handoff", async () => {
  const fixture = createFixture();
  const result = await exchangeNativeHandoffWith(
    exchangeInput({ verifier: "W".repeat(43) }),
    fixture.runWithToken,
  );
  assert.equal(result, null);
  assert.equal(fixture.used, false);
  assert.equal(fixture.sessionData, null);
});

test("rejects a wrong state without consuming the handoff", async () => {
  const fixture = createFixture();
  const result = await exchangeNativeHandoffWith(
    exchangeInput({ state: "X".repeat(43) }),
    fixture.runWithToken,
  );
  assert.equal(result, null);
  assert.equal(fixture.used, false);
  assert.equal(fixture.sessionData, null);
});

test("rejects an expired handoff", async () => {
  const fixture = createFixture({ expiresAt: new Date(Date.now() - 1_000) });
  const result = await exchangeNativeHandoffWith(exchangeInput(), fixture.runWithToken);
  assert.equal(result, null);
  assert.equal(fixture.sessionData, null);
});

test("rejects replay after the first exchange consumes the code", async () => {
  const fixture = createFixture();
  const first = await exchangeNativeHandoffWith(exchangeInput(), fixture.runWithToken);
  const second = await exchangeNativeHandoffWith(exchangeInput(), fixture.runWithToken);
  assert.ok(first);
  assert.equal(second, null);
  assert.ok(fixture.sessionData);
});

test("rejects revoked tenant membership without creating a session", async () => {
  const fixture = createFixture({ membershipStatus: "revoked" });
  const result = await exchangeNativeHandoffWith(exchangeInput(), fixture.runWithToken);
  assert.equal(result, null);
  assert.equal(fixture.used, true);
  assert.equal(fixture.sessionData, null);
});

test("creates a session only after revalidating active tenant membership", async () => {
  const fixture = createFixture();
  const result = await exchangeNativeHandoffWith(exchangeInput(), fixture.runWithToken);

  assert.ok(result);
  assert.equal(result.tenantId, tenantId);
  assert.equal(typeof result.token, "string");
  assert.equal(result.token.length, 43);
  assert.ok(result.expiresAt.getTime() > Date.now());
  assert.deepEqual(fixture.contexts, [identityId, tenantId]);
  const sessionData = fixture.sessionData;
  assert.ok(sessionData);
  assert.equal(sessionData.identityId, identityId);
  assert.equal(sessionData.tenantId, tenantId);
  assert.equal(sessionData.staffUserId, staffUserId);
  assert.equal(sessionData.platform, "android", "the platform proven by the native handoff must be persisted on the session.");
  assert.equal(sessionData.userAgent, "Tenvik Android");
  assert.equal(sessionData.ipAddress, "192.0.2.10");
  assert.match(String(sessionData.tokenHash), /^[a-f0-9]{64}$/);
  assert.notEqual(sessionData.tokenHash, result.token, "only a hash of the new session token may be persisted.");
});

test("native intent is accepted only for the matching Auth0 callback nonce", () => {
  const nonce = "N".repeat(43);
  const raw = Buffer.from(JSON.stringify({
    platform: "android",
    challenge,
    state,
    nonce,
  })).toString("base64url");

  assert.deepEqual(parseNativeIntentCookie(raw, nonce), {
    platform: "android",
    challenge,
    state,
    nonce,
  });
  assert.equal(parseNativeIntentCookie(raw, "X".repeat(43)), null);
  assert.equal(parseNativeIntentCookie(raw, null), null);
  assert.equal(parseNativeIntentCookie(undefined, nonce), null);
});
