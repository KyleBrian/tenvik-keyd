import assert from "node:assert/strict";
import test from "node:test";
import { otherEmailChangePurpose, parseEmailChangePayload } from "./email-change";

test("email-change proofs are bound to one normalized address pair", () => {
  assert.deepEqual(
    parseEmailChangePayload(JSON.stringify({
      changeId: "d2d8e6a8-17d8-4c32-9f3b-1b8dbf1b4f99",
      currentEmail: "Owner@Example.com",
      nextEmail: "New@Example.com",
    })),
    {
      changeId: "d2d8e6a8-17d8-4c32-9f3b-1b8dbf1b4f99",
      currentEmail: "owner@example.com",
      nextEmail: "new@example.com",
    },
  );
});

test("email-change payload rejects malformed, incomplete, and same-address requests", () => {
  assert.equal(parseEmailChangePayload(null), null);
  assert.equal(parseEmailChangePayload("{"), null);
  assert.equal(parseEmailChangePayload(JSON.stringify({
    changeId: "short",
    currentEmail: "owner@example.com",
    nextEmail: "new@example.com",
  })), null);
  assert.equal(parseEmailChangePayload(JSON.stringify({
    changeId: "d2d8e6a8-17d8-4c32-9f3b-1b8dbf1b4f99",
    currentEmail: "owner@example.com",
    nextEmail: "OWNER@example.com",
  })), null);
});

test("old and new mailbox proofs require the opposite purpose", () => {
  assert.equal(otherEmailChangePurpose("change_email_old"), "change_email_new");
  assert.equal(otherEmailChangePurpose("change_email_new"), "change_email_old");
});
