/**
 * A very small SNMP client.
 *
 * WHY THIS EXISTS
 *
 * LLDP and CDP are the two protocols a switch speaks to describe its
 * neighbours. MNDP is MikroTik's own, and it only ever sees MikroTiks.
 * LLDP and CDP are what see the rest of the network — the switches, the
 * access points, the cabinets — and they are spoken over SNMP.
 *
 * There is no SNMP library in this platform's dependency list, and adding
 * one for four OIDs would be a poor trade: the whole of what is needed
 * here is a GETNEXT walk and a BER decoder, and both are small enough to
 * read.
 *
 * WHAT IT DOES
 *
 *   snmpWalk()   walks an OID subtree, one GETNEXT at a time
 *   snmpGet()    reads specific OIDs
 *
 * and the discovery layer turns those into neighbours with names, models
 * and addresses.
 *
 * THE COMMUNITY STRING IS A PASSWORD
 *
 * An SNMP community string is a credential. "public" is the default on
 * most equipment and it is also the reason most equipment should not be
 * reachable from the internet.
 *
 * So the community string is never hard-coded here, never logged, and
 * never returned by an endpoint. It comes from the operator's
 * configuration, per device, encrypted like every other secret.
 *
 * WHY GETNEXT AND NOT GETBULK
 *
 * GETBULK is faster, and it is also more work: it needs the non-repeaters
 * and max-repetitions fields negotiated, and a walk built on it has to
 * handle a device that returns fewer varbinds than asked for. GETNEXT is
 * one varbind at a time and it cannot go wrong in that way.
 *
 * A neighbour table has tens of entries, not thousands. The speed
 * difference is not worth the correctness difference.
 */

import { createSocket } from "node:dgram";

// ---------------------------------------------------------------------------
// BER encoding
// ---------------------------------------------------------------------------

/** BER tags used by SNMP. */
const TAG_INTEGER = 0x02;
const TAG_OCTET_STRING = 0x04;
const TAG_NULL = 0x05;
const TAG_OID = 0x06;
const TAG_SEQUENCE = 0x30;
const TAG_GET_NEXT_REQUEST = 0xa1;

/** SNMP version 2c. */
const SNMP_VERSION_2C = 1;

/**
 * Encode a length.
 *
 * Short form for anything under 128 bytes, long form for the rest. SNMP
 * messages are small, but a neighbour table with long descriptions is not
 * as small as it looks, and the long form has to be right.
 */
export function encodeLength(length: number): Buffer {
  if (length < 0x80) return Buffer.from([length]);

  const bytes: number[] = [];
  let value = length;
  while (value > 0) {
    bytes.unshift(value & 0xff);
    value = Math.floor(value / 256);
  }

  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

/** Wrap a payload in a BER tag and length. */
export function encodeTLV(tag: number, payload: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), encodeLength(payload.length), payload]);
}

/**
 * Encode an integer.
 *
 * SNMP integers are signed and may be any size, but the values used here
 * — a version number, a request id, an error status — all fit in one or
 * two bytes.
 */
export function encodeInteger(value: number): Buffer {
  if (!Number.isInteger(value)) {
    throw new Error("SNMP integers must be whole numbers");
  }

  // Two's complement, minimal length, with a leading zero when the high
  // bit is set (which is how BER says "this is negative").
  const bytes: number[] = [];
  let remaining = value;
  if (remaining === 0) bytes.push(0);

  while (remaining !== 0 && bytes.length < 8) {
    bytes.unshift(remaining & 0xff);
    remaining = remaining >> 8;
  }

  if (bytes.length > 0 && (bytes[0]! & 0x80) !== 0) {
    bytes.unshift(0);
  }

  return encodeTLV(TAG_INTEGER, Buffer.from(bytes));
}

/**
 * Encode an object identifier.
 *
 * The first two sub-identifiers are combined into a single byte — 40 * 1 +
 * 1 for 1.3 — and everything after them is base-128 with the high bit set
 * on all but the last byte of each group.
 */
export function encodeOid(oid: string): Buffer {
  const parts = oid.trim().split(".").map((p) => Number.parseInt(p, 10));
  if (parts.length < 2 || parts.some((p) => !Number.isInteger(p) || p < 0)) {
    throw new Error(`"${oid}" is not an object identifier`);
  }

  const body: number[] = [];

  // The first two sub-identifiers, combined.
  const first = parts[0]! * 40 + parts[1]!;
  body.push(...encodeBase128(first));

  for (const part of parts.slice(2)) {
    body.push(...encodeBase128(part));
  }

  return encodeTLV(TAG_OID, Buffer.from(body));
}

/** One sub-identifier, in base-128 with the continuation bit. */
function encodeBase128(value: number): number[] {
  if (value === 0) return [0];

  const bytes: number[] = [];
  let remaining = value;
  while (remaining > 0) {
    bytes.unshift(remaining & 0x7f);
    remaining = Math.floor(remaining / 128);
  }

  for (let i = 0; i < bytes.length - 1; i++) {
    bytes[i] = bytes[i]! | 0x80;
  }
  return bytes;
}

/**
 * Decode an object identifier from its BER payload (without the tag and
 * length).
 */
export function decodeOidPayload(payload: Buffer): string {
  if (payload.length === 0) return "";

  const parts: number[] = [];
  let current = 0;
  let started = false;

  for (const byte of payload) {
    current = current * 128 + (byte & 0x7f);
    started = true;
    if ((byte & 0x80) === 0) {
      parts.push(current);
      current = 0;
      started = false;
    }
  }

  if (started) return "";

  const first = parts[0]!;
  const head = Math.floor(first / 40);
  const tail = first % 40;
  return [head, tail, ...parts.slice(1)].join(".");
}

/**
 * Build an SNMP message.
 *
 * `requestType` is 0xa0 for GET and 0xa1 for GETNEXT.
 */
export function buildMessage(options: {
  community: string;
  oid: string;
  requestId: number;
  getNext?: boolean;
}): Buffer {
  const pduTag = options.getNext ? TAG_GET_NEXT_REQUEST : 0xa0;

  const varbind = encodeTLV(
    TAG_SEQUENCE,
    Buffer.concat([encodeOid(options.oid), encodeTLV(TAG_NULL, Buffer.alloc(0))]),
  );

  const varbindList = encodeTLV(TAG_SEQUENCE, varbind);

  const pdu = encodeTLV(
    pduTag,
    Buffer.concat([
      encodeInteger(options.requestId),
      encodeInteger(0), // error-status
      encodeInteger(0), // error-index
      varbindList,
    ]),
  );

  return encodeTLV(
    TAG_SEQUENCE,
    Buffer.concat([
      encodeInteger(SNMP_VERSION_2C),
      encodeTLV(TAG_OCTET_STRING, Buffer.from(options.community, "utf8")),
      pdu,
    ]),
  );
}

// ---------------------------------------------------------------------------
// BER decoding
// ---------------------------------------------------------------------------

/** A decoded variable binding. */
export interface Varbind {
  oid: string;
  /** The BER tag of the value. */
  type: number;
  /** The value as text, for the types the platform reads. */
  value: string;
}

interface DecodedTlv {
  tag: number;
  /** The payload, without the tag and length. */
  payload: Buffer;
  /** How many bytes the whole TLV took. */
  size: number;
}

/**
 * Read one TLV at an offset.
 *
 * Returns null when the buffer does not yet hold a complete TLV — which
 * is what happens when a UDP datagram arrives in pieces, and what happens
 * when the buffer is a reply the platform does not understand.
 */
export function decodeTlv(buffer: Buffer, offset = 0): DecodedTlv | null {
  if (offset + 2 > buffer.length) return null;

  const tag = buffer[offset]!;
  let cursor = offset + 1;

  let length = buffer[cursor]!;
  cursor += 1;

  if ((length & 0x80) !== 0) {
    const count = length & 0x7f;
    if (count === 0 || cursor + count > buffer.length) return null;

    length = 0;
    for (let i = 0; i < count; i++) {
      length = length * 256 + buffer[cursor + i]!;
    }
    cursor += count;
  }

  if (cursor + length > buffer.length) return null;

  return {
    tag,
    payload: buffer.subarray(cursor, cursor + length),
    size: cursor + length - offset,
  };
}

/**
 * Decode an integer payload into a signed number.
 */
export function decodeIntegerPayload(payload: Buffer): number {
  if (payload.length === 0) return 0;

  let value = 0;
  for (const byte of payload) {
    value = value * 256 + byte;
  }

  // Two's complement, when the high bit is set.
  if ((payload[0]! & 0x80) !== 0) {
    value -= Math.pow(2, payload.length * 8);
  }

  return value;
}

/**
 * Decode an address payload (the IPADDRESS type) into dotted form.
 */
export function decodeIpPayload(payload: Buffer): string {
  if (payload.length !== 4) return "";
  return [...payload].join(".");
}

/**
 * Decode a variable binding's value into text.
 *
 * The types the platform reads are the display strings, the integers and
 * the addresses. Anything else comes back as its raw type tag, because
 * guessing at a binary value is worse than saying "this was a counter".
 */
export function decodeValue(type: number, payload: Buffer): string {
  switch (type) {
    case TAG_OCTET_STRING:
      return payload.toString("utf8").replace(/\0+$/, "");
    case TAG_INTEGER:
      return String(decodeIntegerPayload(payload));
    case 0x40: // IpAddress
      return decodeIpPayload(payload);
    case 0x41: // Counter32
    case 0x42: // Gauge32 or TimeTicks
    case 0x43: // Unsigned32
      return String(decodeIntegerPayload(payload));
    case TAG_OID:
      return decodeOidPayload(payload);
    case TAG_NULL:
      return "";
    default:
      return payload.toString("hex");
  }
}

/**
 * Parse an SNMP response into its varbinds.
 *
 * A response that is not an SNMP response — which is what a closed UDP
 * port sends back, or a device that speaks something else — is reported
 * as an error rather than as an empty answer. "Nothing answered" and
 * "something answered but it was not SNMP" are different problems.
 */
export function parseMessage(buffer: Buffer): {
  errorStatus: number;
  errorIndex: number;
  varbinds: Varbind[];
} {
  const outer = decodeTlv(buffer);
  if (!outer || outer.tag !== TAG_SEQUENCE) {
    throw new Error("the reply was not an SNMP message");
  }

  let offset = 0;

  const version = decodeTlv(outer.payload, offset);
  if (!version) throw new Error("the SNMP reply was truncated");
  offset += version.size;

  const community = decodeTlv(outer.payload, offset);
  if (!community) throw new Error("the SNMP reply was truncated");
  offset += community.size;

  const pdu = decodeTlv(outer.payload, offset);
  if (!pdu) throw new Error("the SNMP reply was truncated");
  if (pdu.tag !== 0xa2) {
    throw new Error("the SNMP reply was not a response");
  }

  let pduOffset = 0;

  const requestId = decodeTlv(pdu.payload, pduOffset);
  if (!requestId) throw new Error("the SNMP reply was truncated");
  pduOffset += requestId.size;

  const errorStatus = decodeTlv(pdu.payload, pduOffset);
  if (!errorStatus) throw new Error("the SNMP reply was truncated");
  pduOffset += errorStatus.size;

  const errorIndex = decodeTlv(pdu.payload, pduOffset);
  if (!errorIndex) throw new Error("the SNMP reply was truncated");
  pduOffset += errorIndex.size;

  const varbindList = decodeTlv(pdu.payload, pduOffset);
  if (!varbindList || varbindList.tag !== TAG_SEQUENCE) {
    throw new Error("the SNMP reply carried no variable bindings");
  }

  const varbinds: Varbind[] = [];
  let listOffset = 0;

  while (listOffset < varbindList.payload.length) {
    const binding = decodeTlv(varbindList.payload, listOffset);
    if (!binding) break;
    listOffset += binding.size;

    if (binding.tag !== TAG_SEQUENCE) continue;

    let bindingOffset = 0;
    const oid = decodeTlv(binding.payload, bindingOffset);
    if (!oid) continue;
    bindingOffset += oid.size;

    const value = decodeTlv(binding.payload, bindingOffset);
    if (!value) continue;

    varbinds.push({
      oid: decodeOidPayload(oid.payload),
      type: value.tag,
      value: decodeValue(value.tag, value.payload),
    });
  }

  return {
    errorStatus: decodeIntegerPayload(errorStatus.payload),
    errorIndex: decodeIntegerPayload(errorIndex.payload),
    varbinds,
  };
}

// ---------------------------------------------------------------------------
// The conversation
// ---------------------------------------------------------------------------

export interface SnmpOptions {
  host: string;
  community: string;
  timeoutMs?: number;
  /** How many GETNEXTs before the walk gives up. */
  maxSteps?: number;
}

/**
 * Send one SNMP message and wait for the reply.
 *
 * A UDP socket with a timeout: an unanswered SNMP request does not fail,
 * it just never comes back, and a platform that waited forever would hold
 * a discovery run open until the technician gave up.
 */
function exchange(
  host: string,
  community: string,
  message: Buffer,
  timeoutMs: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const socket = createSocket("udp4");
    let settled = false;

    // The timeout is a plain timer rather than the socket's own, because
    // the socket's timeout option is not available on every version of
    // the type definitions, and a timeout that does not compile is a
    // timeout that does not exist.
    const timer = setTimeout(() => {
      finish(new Error(`SNMP request to ${host} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const finish = (error: Error | null, payload?: Buffer): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeAllListeners();
      try {
        socket.close();
      } catch {
        // The socket is already gone. Nothing to do.
      }
      if (error) reject(error);
      else resolve(payload!);
    };

    socket.on("message", (message) => {
      finish(null, message);
    });

    socket.on("error", (err) => {
      finish(new Error(`SNMP request to ${host} failed: ${err.message}`));
    });

    // The source port is left to the OS. Binding explicitly would make
    // two concurrent walks fight over the same port.
    socket.send(message, 0, message.length, 161, host, (err) => {
      if (err) {
        finish(new Error(`SNMP request to ${host} failed: ${err.message}`));
      }
    });
  });
}

/**
 * Read one OID.
 *
 * Returns null when the OID is not there — a device that does not
 * implement the LLDP table answers with noSuchName, and that is an
 * answer, not a failure.
 */
export async function snmpGet(
  options: SnmpOptions,
  oid: string,
): Promise<Varbind | null> {
  const timeoutMs = options.timeoutMs ?? 2000;

  const reply = await exchange(
    options.host,
    options.community,
    buildMessage({
      community: options.community,
      oid,
      requestId: Math.floor(Math.random() * 0x7fffffff),
    }),
    timeoutMs,
  );

  const parsed = parseMessage(reply);

  // 2 is noSuchName, 5 is noSuchObject. Both mean "this device does not
  // have that OID", which for LLDP means "this device does not speak
  // LLDP".
  if (parsed.errorStatus === 2 || parsed.errorStatus === 5) return null;

  if (parsed.errorStatus !== 0) {
    throw new Error(
      `the device answered the SNMP request with error ${parsed.errorStatus}`,
    );
  }

  return parsed.varbinds[0] ?? null;
}

/**
 * Walk an OID subtree.
 *
 * Each GETNEXT returns the next object in the tree, and the walk repeats
 * until it leaves the subtree it was asked about. That last part is what
 * stops a walk from running away over the whole MIB.
 */
export async function snmpWalk(
  options: SnmpOptions,
  rootOid: string,
): Promise<Varbind[]> {
  const timeoutMs = options.timeoutMs ?? 2000;
  const maxSteps = options.maxSteps ?? 500;

  const results: Varbind[] = [];
  let current = rootOid;

  for (let step = 0; step < maxSteps; step++) {
    const reply = await exchange(
      options.host,
      options.community,
      buildMessage({
        community: options.community,
        oid: current,
        requestId: Math.floor(Math.random() * 0x7fffffff),
        getNext: true,
      }),
      timeoutMs,
    );

    const parsed = parseMessage(reply);
    if (parsed.errorStatus !== 0) {
      // noSuchName at the end of a walk is how some devices say "there is
      // nothing more". It is the end, not a failure.
      if (parsed.errorStatus === 2) break;
      throw new Error(
        `the device answered the SNMP walk with error ${parsed.errorStatus}`,
      );
    }

    const binding = parsed.varbinds[0];
    if (!binding) break;

    // The walk has left the subtree. This is the normal end of a walk,
    // and it is the only thing that stops it running away.
    if (!isUnder(binding.oid, rootOid)) break;

    // A device that keeps returning the same OID is broken, and a walk
    // that loops on it would run to maxSteps every time.
    if (binding.oid === current) break;

    results.push(binding);
    current = binding.oid;
  }

  return results;
}

/**
 * Is this OID inside that subtree?
 *
 * The comparison is on the dotted prefix, so 1.3.6.1.4.1.9.9.23.1.2.1.1.4 is
 * under 1.3.6.1.4.1.9.9.23.1.2.1.1 and not under ...1.1.40.
 */
export function isUnder(oid: string, root: string): boolean {
  if (oid === root) return true;
  return oid.startsWith(`${root}.`);
}

/**
 * Strip the index off an OID.
 *
 * A table's varbinds are "1.3.6.1...1.1.9.1", "1.3.6.1...1.1.9.2" and so
 * on — the column OID followed by the row index. Two neighbours on
 * different ports have different indexes, and the index is what tells
 * them apart.
 */
export function oidIndex(oid: string, columnOid: string): string | null {
  if (!oid.startsWith(`${columnOid}.`)) return null;
  return oid.slice(columnOid.length + 1);
}
