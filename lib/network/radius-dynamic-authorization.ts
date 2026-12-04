import { createHash, createHmac } from "node:crypto";
import { createSocket } from "node:dgram";

export const RADIUS_DISCONNECT_REQUEST = 40;
export const RADIUS_DISCONNECT_ACK = 41;
export const RADIUS_DISCONNECT_NAK = 42;
export const RADIUS_COA_REQUEST = 43;
export const RADIUS_COA_ACK = 44;
export const RADIUS_COA_NAK = 45;

export type DynamicAuthorizationCode =
  | typeof RADIUS_DISCONNECT_REQUEST
  | typeof RADIUS_COA_REQUEST;

export type DynamicAuthorizationAttribute =
  | { type: number; value: Buffer | string }
  | { vendorId: number; vendorType: number; value: Buffer | string };

export interface DynamicAuthorizationRequest {
  packet: Buffer;
  requestAuthenticator: Buffer;
  identifier: number;
  code: DynamicAuthorizationCode;
}

export interface DynamicAuthorizationResult {
  ok: boolean;
  code: number | null;
  error?: string;
}

function valueBuffer(value: Buffer | string): Buffer {
  return Buffer.isBuffer(value) ? value : Buffer.from(value, "utf8");
}

export function radiusAttribute(type: number, value: Buffer | string): Buffer {
  const payload = valueBuffer(value);
  if (!Number.isInteger(type) || type < 1 || type > 255) {
    throw new Error(`Invalid RADIUS attribute type: ${type}`);
  }
  if (payload.length > 253) {
    throw new Error(`RADIUS attribute ${type} exceeds 253 value octets`);
  }
  return Buffer.concat([Buffer.from([type, payload.length + 2]), payload]);
}

export function radiusVendorSpecificAttribute(
  vendorId: number,
  vendorType: number,
  value: Buffer | string,
): Buffer {
  if (!Number.isInteger(vendorId) || vendorId < 0 || vendorId > 0xffffffff) {
    throw new Error(`Invalid RADIUS vendor ID: ${vendorId}`);
  }
  if (!Number.isInteger(vendorType) || vendorType < 1 || vendorType > 255) {
    throw new Error(`Invalid RADIUS vendor attribute type: ${vendorType}`);
  }

  const payload = valueBuffer(value);
  // The VSA's Vendor-Length includes its own two octets.
  if (payload.length > 247) {
    throw new Error("RADIUS vendor-specific attribute value is too long");
  }

  const vendorHeader = Buffer.alloc(6);
  vendorHeader.writeUInt32BE(vendorId, 0);
  vendorHeader.writeUInt8(vendorType, 4);
  vendorHeader.writeUInt8(payload.length + 2, 5);
  return radiusAttribute(26, Buffer.concat([vendorHeader, payload]));
}

export function radiusIpv4Attribute(type: number, address: string): Buffer {
  const octets = address.split(".");
  if (
    octets.length !== 4 ||
    octets.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)
  ) {
    throw new Error(`Invalid IPv4 address for RADIUS attribute ${type}: ${address}`);
  }
  return radiusAttribute(type, Buffer.from(octets.map(Number)));
}

/**
 * RFC 5176 dynamic-authorization request authenticator:
 * MD5(Code + Identifier + Length + 16 zero octets + Attributes + Secret).
 * The same construction is used for CoA-Request and Disconnect-Request.
 */
export function buildDynamicAuthorizationRequest(params: {
  code: DynamicAuthorizationCode;
  identifier: number;
  attributes: DynamicAuthorizationAttribute[];
  secret: string;
}): DynamicAuthorizationRequest {
  if (!Number.isInteger(params.identifier) || params.identifier < 0 || params.identifier > 255) {
    throw new Error("RADIUS identifier must be an integer from 0 to 255");
  }
  if (params.code !== RADIUS_COA_REQUEST && params.code !== RADIUS_DISCONNECT_REQUEST) {
    throw new Error(`Unsupported dynamic-authorization request code: ${params.code}`);
  }

  const encodedAttributes = params.attributes.map((attribute) =>
    "vendorId" in attribute
      ? radiusVendorSpecificAttribute(attribute.vendorId, attribute.vendorType, attribute.value)
      : radiusAttribute(attribute.type, attribute.value),
  );
  // Include the optional RFC 5176 Message-Authenticator for packet integrity.
  // It is first encoded as sixteen zero octets.
  const messageAuthenticator = radiusAttribute(80, Buffer.alloc(16));
  const attributes = Buffer.concat([...encodedAttributes, messageAuthenticator]);
  const length = 20 + attributes.length;
  if (length > 4096) throw new Error("RADIUS packet exceeds the 4096-octet maximum");

  const header = Buffer.alloc(4);
  header.writeUInt8(params.code, 0);
  header.writeUInt8(params.identifier, 1);
  header.writeUInt16BE(length, 2);

  const zeroAuthenticator = Buffer.alloc(16);
  const packetForMessageAuthenticator = Buffer.concat([
    header,
    zeroAuthenticator,
    attributes,
  ]);
  // RFC 5176 §3.4: calculate Message-Authenticator first, with both the
  // packet Authenticator and Message-Authenticator fields set to zero.
  const messageAuthenticatorOffset = packetForMessageAuthenticator.length - 16;
  const messageAuthenticatorDigest = createHmac("md5", params.secret)
    .update(packetForMessageAuthenticator)
    .digest();
  messageAuthenticatorDigest.copy(packetForMessageAuthenticator, messageAuthenticatorOffset);

  // Calculate the Request Authenticator after inserting Message-Authenticator.
  const authenticator = createHash("md5")
    .update(header)
    .update(zeroAuthenticator)
    .update(packetForMessageAuthenticator.subarray(20))
    .update(params.secret, "utf8")
    .digest();
  const packet = Buffer.concat([
    header,
    authenticator,
    packetForMessageAuthenticator.subarray(20),
  ]);

  return {
    packet,
    requestAuthenticator: authenticator,
    identifier: params.identifier,
    code: params.code,
  };
}

export function verifyDynamicAuthorizationResponse(params: {
  response: Buffer;
  requestAuthenticator: Buffer;
  identifier: number;
  secret: string;
  expectedCodes: number[];
}): { valid: boolean; code: number | null; error?: string } {
  const { response } = params;
  if (response.length < 20) {
    return { valid: false, code: null, error: "RADIUS response is shorter than 20 octets" };
  }

  const declaredLength = response.readUInt16BE(2);
  if (declaredLength < 20 || declaredLength > 4096 || response.length < declaredLength) {
    return { valid: false, code: response[0]!, error: "RADIUS response length is invalid or truncated" };
  }
  // RFC 5176 permits padding after the declared packet length; ignore it.
  const packet = response.subarray(0, declaredLength);
  if (packet[1] !== params.identifier) {
    return { valid: false, code: packet[0]!, error: "RADIUS response identifier does not match the request" };
  }

  // Message-Authenticator is optional. If supplied, validate it using the
  // original Request Authenticator and a zeroed Message-Authenticator field.
  let offset = 20;
  let sawMessageAuthenticator = false;
  while (offset < declaredLength) {
    const type = packet[offset]!;
    const attributeLength = packet[offset + 1]!;
    if (attributeLength < 2 || offset + attributeLength > declaredLength) {
      return { valid: false, code: packet[0]!, error: "RADIUS response contains a malformed attribute" };
    }
    if (type === 80) {
      if (sawMessageAuthenticator || attributeLength !== 18) {
        return { valid: false, code: packet[0]!, error: "RADIUS Message-Authenticator has an invalid or duplicate value" };
      }
      sawMessageAuthenticator = true;
      const responseAttributes = Buffer.from(packet.subarray(20, declaredLength));
      responseAttributes.fill(0, offset + 2 - 20, offset + 18 - 20);
      const messageAuthenticatorInput = Buffer.concat([
        packet.subarray(0, 4),
        params.requestAuthenticator,
        responseAttributes,
      ]);
      const expectedMessageAuthenticator = createHmac("md5", params.secret)
        .update(messageAuthenticatorInput)
        .digest();
      if (!expectedMessageAuthenticator.equals(packet.subarray(offset + 2, offset + 18))) {
        return { valid: false, code: packet[0]!, error: "RADIUS Message-Authenticator did not validate" };
      }
    }
    offset += attributeLength;
  }

  // Response-Authenticator includes response attributes after the optional
  // Message-Authenticator has been inserted.
  const expected = createHash("md5")
    .update(packet.subarray(0, 4))
    .update(params.requestAuthenticator)
    .update(packet.subarray(20))
    .update(params.secret, "utf8")
    .digest();
  if (!expected.equals(packet.subarray(4, 20))) {
    return { valid: false, code: packet[0]!, error: "RADIUS response authenticator did not validate" };
  }

  const code = packet[0]!;
  if (!params.expectedCodes.includes(code)) {
    return { valid: false, code, error: `Unexpected RADIUS response code ${code}` };
  }

  return { valid: true, code };
}

export async function sendDynamicAuthorizationRequest(params: {
  request: DynamicAuthorizationRequest;
  host: string;
  port: number;
  secret: string;
  timeoutMs?: number;
  retryIntervalMs?: number;
}): Promise<DynamicAuthorizationResult> {
  const timeoutMs = params.timeoutMs ?? 5000;
  const expectedCodes = params.request.code === RADIUS_COA_REQUEST
    ? [RADIUS_COA_ACK, RADIUS_COA_NAK]
    : [RADIUS_DISCONNECT_ACK, RADIUS_DISCONNECT_NAK];

  return new Promise((resolve) => {
    const socket = createSocket("udp4");
    let settled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: DynamicAuthorizationResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (retryTimer) clearTimeout(retryTimer);
      try { socket.close(); } catch { /* already closed */ }
      resolve(result);
    };

    const timer = setTimeout(() => finish({
      ok: false,
      code: null,
      error: `No RADIUS dynamic-authorization response from ${params.host}:${params.port} within ${timeoutMs}ms`,
    }), timeoutMs);

    socket.on("error", (error: Error) => finish({
      ok: false,
      code: null,
      error: `Cannot send RADIUS dynamic-authorization request to ${params.host}:${params.port}: ${error.message}`,
    }));

    socket.on("message", (response: Buffer) => {
      const checked = verifyDynamicAuthorizationResponse({
        response,
        requestAuthenticator: params.request.requestAuthenticator,
        identifier: params.request.identifier,
        secret: params.secret,
        expectedCodes,
      });
      if (!checked.valid) {
        finish({ ok: false, code: checked.code, error: checked.error });
        return;
      }
      const ack = params.request.code === RADIUS_COA_REQUEST ? RADIUS_COA_ACK : RADIUS_DISCONNECT_ACK;
      finish(checked.code === ack
        ? { ok: true, code: checked.code }
        : { ok: false, code: checked.code, error: "The NAS returned a valid negative acknowledgement" });
    });

    const sendSameRequest = () => {
      // Retransmit the identical packet on the same socket. RFC 5176 requires
      // the same Identifier and Request Authenticator for an unchanged retry.
      socket.send(params.request.packet, params.port, params.host, (error) => {
        if (error) finish({
          ok: false,
          code: null,
          error: `Cannot send RADIUS dynamic-authorization request to ${params.host}:${params.port}: ${error.message}`,
        });
      });
    };

    sendSameRequest();
    const retryIntervalMs = params.retryIntervalMs ?? Math.max(1, Math.floor(timeoutMs / 2));
    if (retryIntervalMs < timeoutMs) {
      retryTimer = setTimeout(() => {
        if (!settled) sendSameRequest();
      }, retryIntervalMs);
    }
  });
}
