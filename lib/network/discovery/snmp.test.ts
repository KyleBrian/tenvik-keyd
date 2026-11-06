/**
 * Tests for the SNMP encoder and decoder.
 *
 * WHY THIS FILE EXISTS
 *
 * The SNMP client is hand-written, because the platform needs four OIDs
 * and a dependency for that is a poor trade. Hand-written protocol code
 * is exactly the kind of code that works until it meets a device that
 * answers differently from the one you tested with, so the encoding and
 * the decoding are tested directly.
 *
 * The property that matters is that a message the platform builds can be
 * decoded back to what it was built from, and that a reply shaped the way
 * real equipment shapes it is read correctly.
 */
import { describe, it, expect } from "vitest";
import {
  buildMessage,
  decodeIntegerPayload,
  decodeOidPayload,
  decodeTlv,
  decodeValue,
  encodeInteger,
  encodeLength,
  encodeOid,
  isUnder,
  oidIndex,
  parseMessage,
} from "./snmp";

/**
 * A hand-built SNMP response, shaped the way a switch shapes one.
 *
 * This is the shape the platform has to read: a SEQUENCE holding the
 * version, the community, and a response PDU holding the varbinds.
 */
function buildResponse(
  varbinds: Array<{ oid: string; type: number; value: Buffer }>,
): Buffer {
  const bind = (vb: { oid: string; type: number; value: Buffer }): Buffer => {
    const valueTlv = Buffer.concat([
      Buffer.from([vb.type]),
      encodeLength(vb.value.length),
      vb.value,
    ]);
    return Buffer.concat([
      Buffer.from([0x30]),
      encodeLength(
        encodeOid(vb.oid).length + valueTlv.length,
      ),
      encodeOid(vb.oid),
      valueTlv,
    ]);
  };

  const varbindList = Buffer.concat(varbinds.map(bind));
  const varbindListTlv = Buffer.concat([
    Buffer.from([0x30]),
    encodeLength(varbindList.length),
    varbindList,
  ]);

  const pduBody = Buffer.concat([
    encodeInteger(1234), // request id
    encodeInteger(0), // error status
    encodeInteger(0), // error index
    varbindListTlv,
  ]);
  const pdu = Buffer.concat([Buffer.from([0xa2]), encodeLength(pduBody.length), pduBody]);

  const body = Buffer.concat([
    encodeInteger(1), // v2c
    Buffer.concat([
      Buffer.from([0x04]),
      encodeLength(6),
      Buffer.from("public", "utf8"),
    ]),
    pdu,
  ]);

  return Buffer.concat([Buffer.from([0x30]), encodeLength(body.length), body]);
}

describe("encoding a length", () => {
  it("uses the short form below 128 bytes", () => {
    expect(encodeLength(0)).toEqual(Buffer.from([0x00]));
    expect(encodeLength(127)).toEqual(Buffer.from([0x7f]));
  });

  it("uses the long form above", () => {
    expect(encodeLength(128)).toEqual(Buffer.from([0x81, 0x80]));
    expect(encodeLength(300)).toEqual(Buffer.from([0x82, 0x01, 0x2c]));
  });
});

describe("encoding an integer", () => {
  it("encodes a small value in one byte", () => {
    expect(decodeIntegerPayload(encodeInteger(1).subarray(2))).toBe(1);
    expect(decodeIntegerPayload(encodeInteger(0).subarray(2))).toBe(0);
  });

  it("encodes a version 2c request id", () => {
    expect(decodeIntegerPayload(encodeInteger(123456).subarray(2))).toBe(123456);
  });
});

describe("encoding an object identifier", () => {
  it("round-trips an OID", () => {
    const oid = "1.3.6.1.4.1.9.9.23.1.2.1.1.4";
    const encoded = encodeOid(oid);

    expect(encoded[0]).toBe(0x06); // the OID tag
    expect(decodeOidPayload(encoded.subarray(2))).toBe(oid);
  });

  it("round-trips the LLDP remote systems table", () => {
    const oid = "1.3.6.1.0.8802.1.1.2.1.4.1.1.9";
    expect(decodeOidPayload(encodeOid(oid).subarray(2))).toBe(oid);
  });

  it("refuses something that is not an OID", () => {
    expect(() => encodeOid("not-an-oid")).toThrow();
  });
});

describe("reading a TLV", () => {
  it("reads the tag, the payload and the size", () => {
    const encoded = encodeOid("1.3.6.1.2.1");
    const decoded = decodeTlv(encoded);

    expect(decoded).not.toBeNull();
    expect(decoded!.tag).toBe(0x06);
    expect(decoded!.size).toBe(encoded.length);
  });

  it("says so when the buffer is short", () => {
    expect(decodeTlv(Buffer.from([0x30]))).toBeNull();
    expect(decodeTlv(Buffer.from([0x30, 0x10, 0x01]))).toBeNull();
  });
});

describe("decoding a value", () => {
  it("reads a display string", () => {
    expect(decodeValue(0x04, Buffer.from("edge-router", "utf8"))).toBe(
      "edge-router",
    );
  });

  it("reads an address", () => {
    expect(decodeValue(0x40, Buffer.from([10, 0, 0, 7]))).toBe("10.0.0.7");
  });

  it("reads an integer", () => {
    expect(decodeValue(0x02, Buffer.from([0x01, 0x00]))).toBe("256");
  });
});

describe("parsing a reply", () => {
  it("reads the varbinds a switch would send", () => {
    const reply = buildResponse([
      {
        oid: "1.3.6.1.0.8802.1.1.2.1.4.1.1.9.1",
        type: 0x04,
        value: Buffer.from("core-sw", "utf8"),
      },
      {
        oid: "1.3.6.1.0.8802.1.1.2.1.4.1.1.5.3.1",
        type: 0x40,
        value: Buffer.from([10, 0, 0, 7]),
      },
    ]);

    const parsed = parseMessage(reply);

    expect(parsed.errorStatus).toBe(0);
    expect(parsed.varbinds).toHaveLength(2);
    expect(parsed.varbinds[0]!.oid).toBe("1.3.6.1.0.8802.1.1.2.1.4.1.1.9.1");
    expect(parsed.varbinds[0]!.value).toBe("core-sw");
    expect(parsed.varbinds[1]!.value).toBe("10.0.0.7");
  });

  it("says so when the reply is not SNMP", () => {
    // A closed UDP port answers with an ICMP port-unreachable, which
    // never reaches the socket. But a device that speaks something else
    // does, and "something answered but it was not SNMP" has to be
    // distinguishable from "nothing answered".
    expect(() => parseMessage(Buffer.from("hello", "utf8"))).toThrow(
      /not an SNMP message/,
    );
  });
});

describe("building a request", () => {
  it("builds a message a decoder can read back", () => {
    const message = buildMessage({
      community: "public",
      oid: "1.3.6.1.0.8802.1.1.2.1.4.1.1.9",
      requestId: 42,
    });

    const outer = decodeTlv(message);
    expect(outer).not.toBeNull();
    expect(outer!.tag).toBe(0x30); // a SEQUENCE
  });

  it("puts the community string in the message", () => {
    const message = buildMessage({
      community: "s3cret",
      oid: "1.3.6.1.2.1",
      requestId: 1,
    });

    expect(message.toString("utf8")).toContain("s3cret");
  });
});

describe("the OID helpers", () => {
  it("knows when an OID is under a subtree", () => {
    expect(isUnder("1.3.6.1.2.1.1", "1.3.6.1.2.1")).toBe(true);
    expect(isUnder("1.3.6.1.2.1", "1.3.6.1.2.1")).toBe(true);
    expect(isUnder("1.3.6.1.2.10", "1.3.6.1.2.1")).toBe(false);
  });

  it("takes the row index off a table OID", () => {
    expect(
      oidIndex("1.3.6.1.2.1.1.9.3", "1.3.6.1.2.1.1.9"),
    ).toBe("3");
    expect(oidIndex("1.3.6.1.2.1.1.8", "1.3.6.1.2.1.1.9")).toBeNull();
  });
});
