import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import test from "node:test";
import {
  buildDynamicAuthorizationRequest,
  radiusVendorSpecificAttribute,
  verifyDynamicAuthorizationResponse,
  RADIUS_COA_REQUEST,
  RADIUS_COA_ACK,
  RADIUS_COA_NAK,
  RADIUS_DISCONNECT_REQUEST,
  RADIUS_DISCONNECT_ACK,
} from "./radius-dynamic-authorization";

function responseFor(request: ReturnType<typeof buildDynamicAuthorizationRequest>, code: number, secret: string) {
  const header = Buffer.alloc(4);
  header.writeUInt8(code, 0);
  header.writeUInt8(request.identifier, 1);
  header.writeUInt16BE(20, 2);
  const digest = createHash("md5")
    .update(header)
    .update(request.requestAuthenticator)
    .update(secret, "utf8")
    .digest();
  return Buffer.concat([header, digest]);
}

function responseWithMessageAuthenticator(
  request: ReturnType<typeof buildDynamicAuthorizationRequest>,
  code: number,
  secret: string,
  corruptMessageAuthenticator = false,
) {
  const header = Buffer.alloc(4);
  header.writeUInt8(code, 0);
  header.writeUInt8(request.identifier, 1);
  header.writeUInt16BE(38, 2);
  const attributes = Buffer.from([80, 18, ...Buffer.alloc(16)]);
  const messageAuthenticator = createHmac("md5", secret)
    .update(Buffer.concat([header, request.requestAuthenticator, attributes]))
    .digest();
  if (corruptMessageAuthenticator) messageAuthenticator[0] ^= 0xff;
  messageAuthenticator.copy(attributes, 2);
  const responseAuthenticator = createHash("md5")
    .update(header)
    .update(request.requestAuthenticator)
    .update(attributes)
    .update(secret, "utf8")
    .digest();
  return Buffer.concat([header, responseAuthenticator, attributes]);
}

test("builds RFC 5176 CoA and Disconnect request codes and authenticators", () => {
  const coa = buildDynamicAuthorizationRequest({
    code: RADIUS_COA_REQUEST,
    identifier: 7,
    attributes: [{ type: 1, value: "subscriber-1" }],
    secret: "shared-secret",
  });
  const disconnect = buildDynamicAuthorizationRequest({
    code: RADIUS_DISCONNECT_REQUEST,
    identifier: 8,
    attributes: [{ type: 1, value: "subscriber-1" }],
    secret: "shared-secret",
  });

  assert.equal(coa.packet[0], 43);
  assert.equal(disconnect.packet[0], 40);
  assert.equal(coa.packet.readUInt16BE(2), coa.packet.length);
  assert.notDeepEqual(coa.requestAuthenticator, Buffer.alloc(16));
  const maOffset = coa.packet.length - 16;
  const requestAuthenticatorInput = Buffer.from(coa.packet);
  requestAuthenticatorInput.fill(0, 4, 20);
  requestAuthenticatorInput.fill(0, maOffset, maOffset + 16);
  const expectedMessageAuthenticator = createHmac("md5", "shared-secret")
    .update(requestAuthenticatorInput)
    .digest();
  assert.deepEqual(coa.packet.subarray(maOffset), expectedMessageAuthenticator);
  assert.equal(coa.packet[maOffset - 2], 80);
  assert.equal(coa.packet[maOffset - 1], 18);
  requestAuthenticatorInput.set(expectedMessageAuthenticator, maOffset);
  const expectedRequestAuthenticator = createHash("md5")
    .update(requestAuthenticatorInput.subarray(0, 4))
    .update(Buffer.alloc(16))
    .update(requestAuthenticatorInput.subarray(20))
    .update("shared-secret", "utf8")
    .digest();
  assert.deepEqual(coa.requestAuthenticator, expectedRequestAuthenticator);
  assert.equal(coa.packet[maOffset - 2], 80);
  assert.equal(coa.packet[maOffset - 1], 18);
});

test("encodes MikroTik vendor attributes as Type 26 VSAs", () => {
  const vsa = radiusVendorSpecificAttribute(14988, 8, "10M/5M");
  assert.equal(vsa[0], 26);
  assert.equal(vsa[1], vsa.length);
  assert.equal(vsa.readUInt32BE(2), 14988);
  assert.equal(vsa[6], 8);
  assert.equal(vsa[7], 8);
  assert.equal(vsa.subarray(8).toString(), "10M/5M");
});

test("accepts only correctly authenticated ACK/NAK responses for the matching request", () => {
  const request = buildDynamicAuthorizationRequest({
    code: RADIUS_COA_REQUEST,
    identifier: 9,
    attributes: [],
    secret: "secret",
  });
  const ack = responseFor(request, RADIUS_COA_ACK, "secret");
  const nak = responseFor(request, RADIUS_COA_NAK, "secret");
  const paddedAck = Buffer.concat([ack, Buffer.from([0, 0, 0, 0])]);

  assert.equal(verifyDynamicAuthorizationResponse({
    response: ack,
    requestAuthenticator: request.requestAuthenticator,
    identifier: request.identifier,
    secret: "secret",
    expectedCodes: [RADIUS_COA_ACK, RADIUS_COA_NAK],
  }).valid, true);
  assert.equal(verifyDynamicAuthorizationResponse({
    response: paddedAck,
    requestAuthenticator: request.requestAuthenticator,
    identifier: request.identifier,
    secret: "secret",
    expectedCodes: [RADIUS_COA_ACK, RADIUS_COA_NAK],
  }).valid, true);
  assert.equal(verifyDynamicAuthorizationResponse({
    response: nak,
    requestAuthenticator: request.requestAuthenticator,
    identifier: request.identifier,
    secret: "secret",
    expectedCodes: [RADIUS_COA_ACK, RADIUS_COA_NAK],
  }).valid, true);
  assert.equal(verifyDynamicAuthorizationResponse({
    response: ack,
    requestAuthenticator: request.requestAuthenticator,
    identifier: request.identifier + 1,
    secret: "secret",
    expectedCodes: [RADIUS_COA_ACK, RADIUS_COA_NAK],
  }).valid, false);
  assert.equal(verifyDynamicAuthorizationResponse({
    response: ack,
    requestAuthenticator: request.requestAuthenticator,
    identifier: request.identifier,
    secret: "wrong-secret",
    expectedCodes: [RADIUS_COA_ACK, RADIUS_COA_NAK],
  }).valid, false);
});


test("validates an optional response Message-Authenticator against the request authenticator", () => {
  const request = buildDynamicAuthorizationRequest({
    code: RADIUS_COA_REQUEST,
    identifier: 19,
    attributes: [],
    secret: "secret",
  });
  const validResponse = responseWithMessageAuthenticator(request, RADIUS_COA_ACK, "secret");
  const invalidResponse = responseWithMessageAuthenticator(request, RADIUS_COA_ACK, "secret", true);

  const verify = (response: Buffer) => verifyDynamicAuthorizationResponse({
    response,
    requestAuthenticator: request.requestAuthenticator,
    identifier: request.identifier,
    secret: "secret",
    expectedCodes: [RADIUS_COA_ACK, RADIUS_COA_NAK],
  });

  assert.equal(verify(validResponse).valid, true);
  assert.equal(verify(invalidResponse).valid, false);
  assert.match(verify(invalidResponse).error ?? "", /Message-Authenticator/);
});

test("rejects response codes from the wrong dynamic-authorization exchange", () => {
  const request = buildDynamicAuthorizationRequest({
    code: RADIUS_DISCONNECT_REQUEST,
    identifier: 11,
    attributes: [],
    secret: "secret",
  });
  const response = responseFor(request, RADIUS_DISCONNECT_ACK, "secret");
  const checked = verifyDynamicAuthorizationResponse({
    response,
    requestAuthenticator: request.requestAuthenticator,
    identifier: request.identifier,
    secret: "secret",
    expectedCodes: [RADIUS_COA_ACK, RADIUS_COA_NAK],
  });
  assert.equal(checked.valid, false);
  assert.equal(checked.code, RADIUS_DISCONNECT_ACK);
});

test("rejects malformed and oversized attribute values", () => {
  assert.throws(() => radiusVendorSpecificAttribute(14988, 8, Buffer.alloc(248)));
  assert.throws(() => buildDynamicAuthorizationRequest({
    code: RADIUS_COA_REQUEST,
    identifier: 1,
    attributes: [{ type: 1, value: Buffer.alloc(254) }],
    secret: "secret",
  }));
});
