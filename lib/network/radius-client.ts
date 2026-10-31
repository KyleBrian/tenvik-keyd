/**
 * Minimal RADIUS client (RFC 2865) for verification.
 *
 * Purpose: prove that the RADIUS path works end to end — a real
 * Access-Request is sent to the NAS, and the Access-Accept or Access-Reject
 * response comes back. Checking that a TCP port is open tells you nothing,
 * because a misconfigured shared secret or a missing radcheck row looks
 * identical to a healthy system from the outside.
 *
 * The packet format is:
 *
 *   Code(1) Identifier(1) Length(2) Authenticator(16) Attributes...
 *   Attribute ::= Type(1) Length(1) Value(1..253)
 *
 * The response authenticator is MD5(Code+ID+Length+RequestAuth+Attributes+Secret).
 */

import { createHash, randomBytes } from "node:crypto";
import { createSocket } from "node:dgram";

export const RADIUS_AUTH_PORT = 1812;

const CODE_ACCESS_REQUEST = 1;
const CODE_ACCESS_ACCEPT = 2;
const CODE_ACCESS_REJECT = 3;

const ATTR_USER_NAME = 1;
const ATTR_USER_PASSWORD = 2;
const ATTR_NAS_IP_ADDRESS = 4;
const ATTR_NAS_PORT = 5;
const ATTR_SERVICE_TYPE = 6;
const ATTR_REPLY_MESSAGE = 18;
const ATTR_SESSION_TIMEOUT = 27;
const ATTR_MIKROTIK_RATE_LIMIT = 8; // MikroTik-Rate-Limit, vendor 14988
const ATTR_WISPR_MAX_DOWN = 8; // WISPr-Bandwidth-Max-Down, vendor 14122
const ATTR_WISPR_MAX_UP = 7;

export interface RadiusTestResult {
  ok: boolean;
  /** "accept" | "reject" | "timeout" | "error" */
  outcome: string;
  replyMessage?: string;
  sessionTimeout?: number;
  attributes: Array<{ type: number; name: string; value: string }>;
  durationMs: number;
  error?: string;
}

/**
 * Encode the User-Password attribute (RFC 2865 section 5.2).
 *
 * The password is padded to a multiple of 16, then each byte is XORed with
 * the preceding ciphertext byte, with the first byte XORed against the
 * request authenticator.
 */
function encodeUserPassword(
  password: string,
  authenticator: Buffer,
): Buffer {
  const raw = Buffer.from(password, "utf8");
  const padded = Buffer.alloc(Math.ceil(raw.length / 16) * 16 || 16);
  raw.copy(padded);

  const out = Buffer.alloc(padded.length);
  let previous = authenticator;

  for (let i = 0; i < padded.length; i++) {
    const byte = padded[i]!;
    out[i] = byte ^ previous[i % 16]!;
    previous = out.subarray(i, i + 1);
  }

  return out;
}

function attribute(type: number, value: Buffer): Buffer {
  const header = Buffer.from([type, value.length + 2]);
  return Buffer.concat([header, value]);
}

function ipAttribute(type: number, ip: string): Buffer {
  return attribute(type, Buffer.from(ip.split(".").map(Number)));
}

function stringAttribute(type: number, value: string): Buffer {
  return attribute(type, Buffer.from(value, "utf8"));
}

function intAttribute(type: number, value: number): Buffer {
  const buf = Buffer.alloc(4);
  buf.writeInt32BE(value);
  return attribute(type, buf);
}

/** Build a complete Access-Request packet. */
export function buildAccessRequest(params: {
  username: string;
  password: string;
  secret: string;
  nasIp: string;
  nasPort?: number;
  identifier?: number;
}): Buffer {
  const identifier = params.identifier ?? Math.floor(Math.random() * 256);
  const authenticator = randomBytes(16);

  const attrs = Buffer.concat([
    stringAttribute(ATTR_USER_NAME, params.username),
    attribute(ATTR_USER_PASSWORD, encodeUserPassword(params.password, authenticator)),
    ipAttribute(ATTR_NAS_IP_ADDRESS, params.nasIp),
    intAttribute(ATTR_NAS_PORT, params.nasPort ?? 1812),
    // Framed-Protocol = PPP for PPPoE access.
    intAttribute(ATTR_SERVICE_TYPE, 2),
  ]);

  const length = 20 + attrs.length;
  const header = Buffer.alloc(4);
  header.writeUInt8(CODE_ACCESS_REQUEST, 0);
  header.writeUInt8(identifier, 1);
  header.writeUInt16BE(length, 2);

  return Buffer.concat([header, authenticator, attrs]);
}

/** Parse a response packet into its attributes. */
export function parseAttributes(packet: Buffer): Array<{
  type: number;
  name: string;
  value: string;
}> {
  const out: Array<{ type: number; name: string; value: string }> = [];
  let offset = 20;

  while (offset < packet.length) {
    const type = packet[offset]!;
    const len = packet[offset + 1]!;
    if (len < 2 || offset + len > packet.length) break;

    const value = packet.subarray(offset + 2, offset + len);
    const name = attributeName(type, value);
    out.push({
      type,
      name: name ?? `Type ${type}`,
      value: name ? formatValue(value) : value.toString("hex"),
    });
    offset += len;
  }

  return out;
}

function attributeName(type: number, _value: Buffer): string | null {
  switch (type) {
    case ATTR_REPLY_MESSAGE:
      return "Reply-Message";
    case ATTR_SESSION_TIMEOUT:
      return "Session-Timeout";
    case ATTR_NAS_PORT:
      return "NAS-Port";
    default:
      return null;
  }
}

function formatValue(value: Buffer): string {
  const printable = value.toString("utf8");
  // eslint-disable-next-line no-control-regex
  return /^[\x20-\x7e]+$/.test(printable) ? printable : value.toString("hex");
}

/**
 * Verify the response authenticator.
 *
 * MD5(Code + ID + Length + RequestAuth + ResponseAttrs + Secret) must equal
 * the authenticator in the response. A mismatch means the shared secret is
 * wrong on one side — which is a configuration bug worth catching, not
 * something to paper over.
 */
export function verifyResponseAuthenticator(
  response: Buffer,
  requestAuthenticator: Buffer,
  secret: string,
): boolean {
  if (response.length < 20) return false;

  // RFC 2865: Response Authenticator =
  //   MD5(Code + ID + Length + RequestAuthenticator + Attributes + Secret)
  //
  // The response authenticator itself is EXCLUDED from the computation, so
  // only the first four bytes (Code, ID, Length) of the response header are
  // hashed, followed by the request authenticator and the attributes.
  const expected = createHash("md5")
    .update(response.subarray(0, 4)) // Code + ID + Length
    .update(requestAuthenticator)
    .update(response.subarray(20)) // Attributes
    .update(secret)
    .digest();

  return expected.equals(response.subarray(4, 20));
}

/**
 * Send an Access-Request and wait for the verdict.
 *
 * The timeout is the important part: a NAS that never answers and a NAS that
 * rejects are very different problems, and the dashboard must be able to tell
 * the operator which one they have.
 */
export async function testRadiusAuth(params: {
  nasIp: string;
  nasPort?: number;
  secret: string;
  username: string;
  password: string;
  timeoutMs?: number;
}): Promise<RadiusTestResult> {
  const started = Date.now();
  const timeoutMs = params.timeoutMs ?? 5000;
  const port = params.nasPort ?? RADIUS_AUTH_PORT;

  const request = buildAccessRequest({
    username: params.username,
    password: params.password,
    secret: params.secret,
    nasIp: params.nasIp,
    nasPort: port,
  });
  const requestAuthenticator = request.subarray(4, 20);

  return new Promise<RadiusTestResult>((resolve) => {
    // RADIUS runs over UDP. A TCP socket would never complete the exchange
    // and every result would read as a timeout.
    const socket = createSocket("udp4");
    let settled = false;

    const finish = (result: Omit<RadiusTestResult, "durationMs">) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // Already closed. Nothing to do.
      }
      resolve({ ...result, durationMs: Date.now() - started });
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        outcome: "timeout",
        attributes: [],
        error: `No RADIUS response within ${timeoutMs}ms. Check that the router is configured as a RADIUS client and that UDP ${port} is reachable.`,
      });
    }, timeoutMs);

    socket.on("error", (err: Error) => {
      finish({
        ok: false,
        outcome: "error",
        attributes: [],
        error: `Cannot reach RADIUS at ${params.nasIp}:${port} — ${err.message}`,
      });
    });

    socket.on("message", (response: Buffer) => {
      if (response.length < 20) {
        finish({
          ok: false,
          outcome: "error",
          attributes: [],
          error: "RADIUS response is shorter than the minimum packet length.",
        });
        return;
      }

      const code = response[0]!;
      const length = response.readUInt16BE(2);
      if (response.length < length) {
        finish({
          ok: false,
          outcome: "error",
          attributes: [],
          error: "Truncated RADIUS response.",
        });
        return;
      }

      const packet = response.subarray(0, length);
      const attributes = parseAttributes(packet);

      const authenticatorValid = verifyResponseAuthenticator(
        packet,
        requestAuthenticator,
        params.secret,
      );

      const reply = attributes.find(
        (a) => a.type === ATTR_REPLY_MESSAGE,
      )?.value;

      if (code === CODE_ACCESS_ACCEPT) {
        const timeoutAttribute = attributes.find(
          (a) => a.type === ATTR_SESSION_TIMEOUT,
        );

        finish({
          ok: true,
          outcome: "accept",
          replyMessage: reply,
          sessionTimeout: timeoutAttribute
            ? Number(
                Buffer.from(timeoutAttribute.value, "hex").readInt32BE(0),
              )
            : undefined,
          attributes,
          error: authenticatorValid
            ? undefined
            : "WARNING: response authenticator did not validate. The shared secret differs between the RADIUS server and the router.",
        });
        return;
      }

      if (code === CODE_ACCESS_REJECT) {
        finish({
          ok: false,
          outcome: "reject",
          replyMessage: reply,
          attributes,
          error:
            reply ??
            "Access-Reject. The credentials are wrong, expired, or suspended — check the radcheck row and the subscription status.",
        });
        return;
      }

      finish({
        ok: false,
        outcome: "error",
        attributes,
        error: `Unexpected RADIUS response code ${code}.`,
      });
    });

    socket.send(request, port, params.nasIp, (err) => {
      if (err) {
        finish({
          ok: false,
          outcome: "error",
          attributes: [],
          error: `Cannot reach RADIUS at ${params.nasIp}:${port} — ${err.message}`,
        });
      }
    });
  });
}

/**
 * CoA request builder — used to push a rate change to a live session.
 * Kept here alongside the client so the shared-secret handling is consistent.
 */
export function buildCoaPacket(params: {
  username: string;
  sessionId: string;
  nasIp: string;
  secret: string;
  newRateLimit?: string;
  sessionTimeout?: number;
  identifier?: number;
}): Buffer {
  const identifier = params.identifier ?? Math.floor(Math.random() * 256);
  const authenticator = randomBytes(16);

  const attrs = [
    stringAttribute(ATTR_USER_NAME, params.username),
    // MikroTik expects the session id lowercase hex without a 0x prefix.
    stringAttribute(ATTR_SESSION_ID, params.sessionId.replace(/^0x/i, "").toLowerCase()),
    ipAttribute(ATTR_NAS_IP_ADDRESS, params.nasIp),
  ];

  if (params.newRateLimit) {
    attrs.push(stringAttribute(ATTR_MIKROTIK_RATE_LIMIT, params.newRateLimit));
  }
  if (params.sessionTimeout !== undefined) {
    attrs.push(intAttribute(ATTR_SESSION_TIMEOUT, params.sessionTimeout));
  }

  const payload = Buffer.concat(attrs);
  const length = 20 + payload.length;
  const header = Buffer.alloc(4);
  header.writeUInt8(11, 0); // CoA-Request
  header.writeUInt8(identifier, 1);
  header.writeUInt16BE(length, 2);

  return Buffer.concat([header, authenticator, payload]);
}

const ATTR_SESSION_ID = 32;

export { ATTR_WISPR_MAX_DOWN, ATTR_WISPR_MAX_UP };
