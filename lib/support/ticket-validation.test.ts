import assert from "node:assert/strict";
import test from "node:test";

import {
  isTicketPriority,
  isTicketStatus,
  ticketResolutionTimestamp,
} from "./ticket-validation";

test("ticket status accepts only supported lifecycle states", () => {
  assert.equal(isTicketStatus("open"), true);
  assert.equal(isTicketStatus("waiting_customer"), true);
  assert.equal(isTicketStatus("resolved"), true);
  assert.equal(isTicketStatus("deleted"), false);
  assert.equal(isTicketStatus("pending"), false);
});

test("ticket priority accepts only supported levels", () => {
  assert.equal(isTicketPriority("low"), true);
  assert.equal(isTicketPriority("urgent"), true);
  assert.equal(isTicketPriority("critical"), false);
});

test("reopening a ticket clears its resolved timestamp", () => {
  const now = new Date("2026-12-03T10:00:00.000Z");
  assert.equal(ticketResolutionTimestamp("resolved", now), now);
  assert.equal(ticketResolutionTimestamp("closed", now), now);
  assert.equal(ticketResolutionTimestamp("in_progress", now), null);
  assert.equal(ticketResolutionTimestamp("waiting_customer", now), null);
});
