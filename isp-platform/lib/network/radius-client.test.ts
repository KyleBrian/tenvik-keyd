import { describe, it, expect } from "vitest";
import {
  buildAccessRequest,
  parseAttributes,
  verifyResponseAuthenticator,
  buildCoaPacket,
} from "./radius-client";
import { createHash } from "node:crypto";

describe("RADIUS Access-Request encoding", () => {
  it("produces a well-formed packet", () => {
    const pkt = buildAccessRequest({
      username: "acc0001",
      password: "secret",
      secret: "shared",
      nasIp: "10.44.0.2",
    });

    expect(pkt[0]).toBe(1); // Access-Request
    expect(pkt.readUInt16BE(2)).toBe(pkt.length);
    expect(pkt.length).toBeGreaterThan(20);
  });

  it("encodes the username as a User-Name attribute", () => {
    const pkt = buildAccessRequest({
      username: "acc0001",
      password: "secret",
      secret: "shared",
      nasIp: "10.44.0.2",
    });
    const attrs = parseAttributes(pkt);
    // The username must be findable so a failure is diagnosable.
    const encoded = pkt.subarray(20).toString("latin1");
    expect(encoded).toContain("acc0001");
    expect(attrs.length).toBeGreaterThan(0);
  });

  it("pads the password to a multiple of 16 bytes", () => {
    const short = buildAccessRequest({
      username: "u",
      password: "short",
      secret: "s",
      nasIp: "10.0.0.1",
    });
    const long = buildAccessRequest({
      username: "u",
      password: "a-very-long-password-over-16-bytes",
      secret: "s",
      nasIp: "10.0.0.1",
    });
    // The encoded password attribute length must be a multiple of 16 plus 2
    // for the attribute header.
    const longLen = long.length - short.length;
    expect(longLen % 16).toBe(0);
  });
});

describe("RADIUS response authenticator", () => {
  it("validates a correctly computed authenticator", () => {
    const secret = "shared-secret";
    const request = buildAccessRequest({
      username: "u",
      password: "p",
      secret,
      nasIp: "10.0.0.1",
    });
    const requestAuth = request.subarray(4, 20);

    // Build a response the way a server would.
    const code = Buffer.from([2]); // Access-Accept
    const id = request[1]!;
    const attr = Buffer.concat([Buffer.from([1, 2 + 4]), Buffer.from("hi")]);
    const length = Buffer.alloc(2);
    length.writeUInt16BE(20 + attr.length, 0);

    const attrs = Buffer.concat([attr]);
    const authenticator = createHash("md5")
      .update(code)
      .update(Buffer.from([id]))
      .update(length)
      .update(requestAuth)
      .update(attrs)
      .update(secret)
      .digest();

    const response = Buffer.concat([code, Buffer.from([id]), length, authenticator, attrs]);

    expect(verifyResponseAuthenticator(response, requestAuth, secret)).toBe(true);
  });

  it("rejects an authenticator computed with the wrong secret", () => {
    const request = buildAccessRequest({
      username: "u",
      password: "p",
      secret: "right",
      nasIp: "10.0.0.1",
    });
    const requestAuth = request.subarray(4, 20);

    const code = Buffer.from([2]);
    const length = Buffer.alloc(2);
    length.writeUInt16BE(20, 0);
    const authenticator = createHash("md5")
      .update(code)
      .update(Buffer.from([request[1]!]))
      .update(length)
      .update(requestAuth)
      .update("wrong")
      .digest();

    const response = Buffer.concat([code, Buffer.from([request[1]!]), length, authenticator]);

    expect(verifyResponseAuthenticator(response, requestAuth, "right")).toBe(false);
  });
});

describe("RADIUS CoA encoding", () => {
  it("normalises the session id to lowercase without a 0x prefix", () => {
    // RouterOS stores the session id as uppercase hex with a 0x prefix.
    // CoA sent in that format is silently rejected by the router.
    const pkt = buildCoaPacket({
      username: "acc0001",
      sessionId: "0xD6D83C1EBF4F",
      nasIp: "10.44.0.2",
      secret: "s",
      newRateLimit: "2M/20M",
    });

    const body = pkt.subarray(20).toString("latin1");
    expect(body).toContain("d6d83c1ebf4f");
    expect(body).not.toContain("0x");
    expect(body).not.toContain("D6D83C1EBF4F");
  });

  it("uses the CoA-Request code", () => {
    const pkt = buildCoaPacket({
      username: "u",
      sessionId: "abc",
      nasIp: "10.0.0.1",
      secret: "s",
    });
    expect(pkt[0]).toBe(11);
  });
});
