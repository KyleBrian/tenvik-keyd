import { describe, it, expect, afterEach, vi } from "vitest";
import { createHash } from "node:crypto";
import { createSocket, type Socket } from "node:dgram";

import {
  buildCoaRequest,
  fupEnforce,
  ingestUsage,
  FUP_ENFORCE_JOB,
  INGEST_USAGE_JOB,
  sendCoa,
} from "./usage";
import { getJobHandler, listJobHandlers } from "../registry";
import type { JobContext } from "../types";

const RADIUS_ENV = ["RADIUS_DB_URL", "FREERADIUS_DATABASE_URL", "RADIUS_DATABASE_URL"];

const originalEnv: Record<string, string | undefined> = {};

function clearRadiusEnv(): void {
  for (const name of RADIUS_ENV) {
    if (!(name in originalEnv)) originalEnv[name] = process.env[name];
    delete process.env[name];
  }
}

function restoreRadiusEnv(): void {
  for (const name of RADIUS_ENV) {
    const value = originalEnv[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

const context: JobContext = {
  jobId: "00000000-0000-0000-0000-000000000000",
  kind: INGEST_USAGE_JOB,
  tenantId: "00000000-0000-0000-0000-000000000000",
  payload: {},
  attempts: 1,
};

afterEach(() => {
  restoreRadiusEnv();
  vi.restoreAllMocks();
});

describe("registration", () => {
  it("registers both handlers with the job registry", () => {
    expect(getJobHandler(INGEST_USAGE_JOB)).toBe(ingestUsage);
    expect(getJobHandler(FUP_ENFORCE_JOB)).toBe(fupEnforce);
    expect(listJobHandlers()).toContain(INGEST_USAGE_JOB);
    expect(listJobHandlers()).toContain(FUP_ENFORCE_JOB);
  });
});

describe("ingest_usage without a FreeRADIUS database", () => {
  it("fails loudly instead of reporting an empty success", async () => {
    clearRadiusEnv();
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await ingestUsage(context);

    expect(result.ok).toBe(false);
    expect(result.detail).toContain("RADIUS_DB_URL");
    expect(result.detail).toContain("No usage rollups were written");
  });

  it("says why in the log, not only in the result", async () => {
    clearRadiusEnv();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    await ingestUsage(context);

    expect(logged).toHaveBeenCalled();
    expect(String(logged.mock.calls[0]?.[0])).toContain("ingest_usage");
  });
});

describe("fup_enforce without a FreeRADIUS database", () => {
  it("fails loudly instead of reporting a clean sweep", async () => {
    clearRadiusEnv();
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await fupEnforce({ ...context, kind: FUP_ENFORCE_JOB });

    expect(result.ok).toBe(false);
    expect(result.detail).toContain("RADIUS_DB_URL");
    expect(result.detail).toContain("No fair-use throttle was applied");
  });
});

describe("the CoA request", () => {
  it("is a well-formed CoA-Request", () => {
    const { packet } = buildCoaRequest({
      username: "acc0001",
      sessionId: "00a1b2c3",
      nasIp: "10.44.0.2",
      secret: "shared",
      identifier: 7,
      attributes: [
        { attribute: "User-Name", value: "acc0001" },
        { attribute: "Acct-Session-Id", value: "00a1b2c3" },
        { attribute: "NAS-IP-Address", value: "10.44.0.2" },
        { attribute: "Mikrotik-Rate-Limit", value: "128k/128k" },
      ],
    });

    expect(packet[0]).toBe(11); // CoA-Request
    expect(packet[1]).toBe(7); // identifier
    expect(packet.readUInt16BE(2)).toBe(packet.length);
    expect(packet.length).toBeGreaterThan(20);
  });

  it("carries the session id and the throttled rate", () => {
    const { packet } = buildCoaRequest({
      username: "acc0001",
      sessionId: "00a1b2c3",
      nasIp: "10.44.0.2",
      secret: "shared",
      attributes: [
        { attribute: "User-Name", value: "acc0001" },
        { attribute: "Acct-Session-Id", value: "00a1b2c3" },
        { attribute: "Mikrotik-Rate-Limit", value: "128k/128k" },
      ],
    });

    const body = packet.subarray(20).toString("latin1");
    expect(body).toContain("acc0001");
    expect(body).toContain("00a1b2c3");
    expect(body).toContain("128k/128k");
  });

  it("refuses to build a packet with an attribute it cannot encode", () => {
    expect(() =>
      buildCoaRequest({
        username: "acc0001",
        sessionId: "abc",
        nasIp: "10.44.0.2",
        secret: "shared",
        attributes: [{ attribute: "Not-An-Attribute", value: "x" }],
      }),
    ).toThrow(/Unknown RADIUS attribute/);
  });
});

describe("sending a CoA", () => {
  const servers: Socket[] = [];

  afterEach(() => {
    for (const server of servers.splice(0)) server.close();
  });

  /** A NAS that answers a CoA request the way a router does. */
  function fakeNas(
    reply: (request: Buffer, secret: string) => Buffer | null,
  ): Promise<{ host: string; port: number }> {
    return new Promise((resolve) => {
      const server = createSocket("udp4");
      servers.push(server);

      server.on("message", (request, rinfo) => {
        const response = reply(request, "shared");
        if (response) server.send(response, rinfo.port, rinfo.address);
      });

      server.bind(0, "127.0.0.1", () => {
        const address = server.address();
        resolve({ host: "127.0.0.1", port: address.port });
      });
    });
  }

  /** A CoA-ACK (or NAK) built the way a NAS builds it. */
  function coaResponse(
    request: Buffer,
    secret: string,
    code: number,
  ): Buffer {
    const identifier = request[1]!;
    const requestAuth = request.subarray(4, 20);
    const length = 20;

    const header = Buffer.alloc(4);
    header.writeUInt8(code, 0);
    header.writeUInt8(identifier, 1);
    header.writeUInt16BE(length, 2);

    const authenticator = createHash("md5")
      .update(header)
      .update(requestAuth)
      .update(Buffer.alloc(0))
      .update(secret)
      .digest();

    return Buffer.concat([header, authenticator]);
  }

  const throttle = {
    username: "acc0001",
    sessionId: "00a1b2c3",
    throttleKbps: 128,
    reason: "over the cap",
    attributes: [
      { attribute: "Acct-Session-Id", value: "00a1b2c3" },
      { attribute: "Mikrotik-Rate-Limit", value: "128k/128k" },
    ],
  };

  it("is accepted by a NAS that answers with a CoA-ACK", async () => {
    const nas = await fakeNas((request, secret) =>
      coaResponse(request, secret, 12),
    );

    const result = await sendCoa(
      { host: nas.host, port: nas.port, secret: "shared" },
      throttle,
    );

    expect(result.ok).toBe(true);
    expect(result.code).toBe(12);
  });

  it("reports a refusal from the NAS", async () => {
    const nas = await fakeNas((request, secret) =>
      coaResponse(request, secret, 13),
    );

    const result = await sendCoa(
      { host: nas.host, port: nas.port, secret: "shared" },
      throttle,
    );

    expect(result.ok).toBe(false);
    expect(result.error).toContain("CoA-NAK");
  });

  it("reports a shared secret that does not match", async () => {
    const nas = await fakeNas((request) => coaResponse(request, "other", 12));

    const result = await sendCoa(
      { host: nas.host, port: nas.port, secret: "shared" },
      throttle,
    );

    expect(result.ok).toBe(false);
    expect(result.error).toContain("shared secret");
  });
});
