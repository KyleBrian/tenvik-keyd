import assert from "node:assert/strict";
import test from "node:test";
import { selectUniqueStkIntentCandidate } from "./stk-callback";

const first = { id: "intent-1", amountMinor: 15000n };
const second = { id: "intent-2", amountMinor: 25000n };

test("selects the only intent matching the callback amount", () => {
  assert.equal(
    selectUniqueStkIntentCandidate([first, second], 150),
    first,
  );
});

test("fails closed when multiple intents match the same amount", () => {
  assert.equal(
    selectUniqueStkIntentCandidate(
      [first, { id: "intent-3", amountMinor: 15000n }],
      150,
    ),
    null,
  );
});

test("does not select an intent when the callback amount differs", () => {
  assert.equal(selectUniqueStkIntentCandidate([first], 250), null);
});

test("rejects invalid callback amounts", () => {
  assert.equal(selectUniqueStkIntentCandidate([first], 0), null);
  assert.equal(selectUniqueStkIntentCandidate([first], 150.5), null);
});
