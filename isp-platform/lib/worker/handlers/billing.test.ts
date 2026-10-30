import { describe, it, expect } from "vitest";
import {
  buildDisconnectRequest,
  findSessionsForUser,
  handleGenerateInvoices,
  handleInitiateTrialConversion,
  handlePostLedgerEntry,
  handleProvisionSubscription,
  handleReleaseService,
  handleSuspendSubscription,
  withdrawAccess,
  type NasTarget,
} from "./billing";
import { getJobHandler, listJobHandlers } from "@/lib/worker/registry";

const KINDS = [
  "post_ledger_entry",
  "release_service",
  "suspend_subscription",
  "provision_subscription",
  "initiate_trial_conversion",
  "generate_invoices",
];

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

describe("handler registration", () => {
  it("registers every billing handler with the shared registry", () => {
    for (const kind of KINDS) {
      expect(getJobHandler(kind)).toBeTypeOf("function");
    }
  });

  it("keeps the registry the single place handlers are found", () => {
    const registered = listJobHandlers();
    for (const kind of KINDS) {
      expect(registered).toContain(kind);
    }
  });

  it("has no handler for a kind nobody owns, so the dispatcher fails loudly", () => {
    // The dispatcher turns this into an error. A job that is silently
    // skipped is a job whose work never happens.
    expect(getJobHandler("no_such_job_kind")).toBeUndefined();
  });

  it("exports the handlers so they can be exercised directly", () => {
    expect(handlePostLedgerEntry).toBeTypeOf("function");
    expect(handleReleaseService).toBeTypeOf("function");
    expect(handleSuspendSubscription).toBeTypeOf("function");
    expect(handleProvisionSubscription).toBeTypeOf("function");
    expect(handleInitiateTrialConversion).toBeTypeOf("function");
    expect(handleGenerateInvoices).toBeTypeOf("function");
  });
});

// ---------------------------------------------------------------------------
// The disconnect request
// ---------------------------------------------------------------------------

function parseAttributes(
  packet: Buffer,
): Array<{ type: number; value: Buffer }> {
  const out: Array<{ type: number; value: Buffer }> = [];
  let offset = 20;

  while (offset < packet.length) {
    const type = packet[offset]!;
    const length = packet[offset + 1]!;
    if (length < 2 || offset + length > packet.length) break;
    out.push({ type, value: packet.subarray(offset + 2, offset + length) });
    offset += length;
  }

  return out;
}

describe("buildDisconnectRequest", () => {
  const packet = buildDisconnectRequest({
    username: "acc0001",
    sessionId: "d6d83c1ebf4f",
    nasIp: "10.44.0.2",
    identifier: 7,
  });

  it("is a CoA-Request", () => {
    expect(packet[0]).toBe(11);
    expect(packet[1]).toBe(7);
    expect(packet.readUInt16BE(2)).toBe(packet.length);
  });

  it("carries the user name and the session id", () => {
    const attributes = parseAttributes(packet);
    const userName = attributes.find((a) => a.type === 1);
    const sessionId = attributes.find((a) => a.type === 32);

    expect(userName?.value.toString("utf8")).toBe("acc0001");
    expect(sessionId?.value.toString("utf8")).toBe("d6d83c1ebf4f");
  });

  it("carries the NAS IP address", () => {
    const nasIp = parseAttributes(packet).find((a) => a.type === 4);
    expect([...nasIp!.value]).toEqual([10, 44, 0, 2]);
  });

  it("is a Disconnect-Request, not a plain CoA", () => {
    // Acct-Terminate-Cause = User Request is what asks the NAS to drop the
    // session rather than to re-authorise it.
    const cause = parseAttributes(packet).find((a) => a.type === 28);
    expect(cause).toBeDefined();
    expect(cause!.value.readUInt32BE(0)).toBe(1);
  });

  it("never carries the shared secret", () => {
    expect(packet.toString("latin1")).not.toContain("secret");
  });
});

// ---------------------------------------------------------------------------
// Finding the live session
// ---------------------------------------------------------------------------

describe("findSessionsForUser", () => {
  const sessions = [
    { ".id": "*1", name: "acc0001", address: "10.10.10.5" },
    { ".id": "*2", name: "acc0002", address: "10.10.10.6" },
    { ".id": "*3", user: "ACC0001", address: "10.10.10.7" },
  ];

  it("finds the sessions that belong to the subscriber", () => {
    const found = findSessionsForUser(sessions, "acc0001");
    expect(found.map((s) => s[".id"])).toEqual(["*1", "*3"]);
  });

  it("matches the hotspot field as well", () => {
    const found = findSessionsForUser(
      [{ ".id": "*9", user: "acc0009" }],
      "acc0009",
    );
    expect(found).toHaveLength(1);
  });

  it("does not match somebody else's session", () => {
    expect(findSessionsForUser(sessions, "acc0002")).toHaveLength(1);
    expect(findSessionsForUser(sessions, "acc9999")).toHaveLength(0);
  });

  it("handles an empty router", () => {
    expect(findSessionsForUser([], "acc0001")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Withdrawing access
// ---------------------------------------------------------------------------

describe("withdrawAccess", () => {
  const device: NasTarget = {
    id: "nas-1",
    name: "Edge PPPoE 01",
    nasName: "10.44.0.2",
    secret: "shared-secret",
    coaPort: 3799,
    vendor: "mikrotik",
    routerUsername: null,
    routerPassword: null,
    ipAddress: null,
  };

  it("records the failure when there is no router to disconnect on", async () => {
    const outcome = await withdrawAccess({
      nasDevices: [device],
      radiusUsername: "acc0001",
      routerOs: null,
      timeoutMs: 200,
    });

    // Nothing was disconnected, and the result says so instead of claiming
    // a success.
    expect(outcome.disconnected).toBe(0);
    expect(outcome.failures.length).toBeGreaterThan(0);
    expect(outcome.failures.join(" ")).toMatch(/RouterOS/i);
  });

  it("records the failure when the tenant has no NAS device", async () => {
    const outcome = await withdrawAccess({
      nasDevices: [],
      radiusUsername: "acc0001",
      routerOs: null,
      timeoutMs: 200,
    });

    expect(outcome.disconnected).toBe(0);
    expect(outcome.failures.join(" ")).toMatch(/no active NAS device/i);
  });

  it("records the failure when the subscription has no RADIUS username", async () => {
    const outcome = await withdrawAccess({
      nasDevices: [device],
      radiusUsername: "",
      routerOs: null,
      timeoutMs: 200,
    });

    expect(outcome.disconnected).toBe(0);
    expect(outcome.failures.join(" ")).toMatch(/RADIUS username/i);
  });

  it("records the failure when the router cannot be reached", async () => {
    const outcome = await withdrawAccess({
      nasDevices: [device],
      radiusUsername: "acc0001",
      routerOs: { username: "admin", password: "wrong" },
      timeoutMs: 300,
    });

    expect(outcome.disconnected).toBe(0);
    expect(outcome.failures.length).toBeGreaterThan(0);
  });
});
