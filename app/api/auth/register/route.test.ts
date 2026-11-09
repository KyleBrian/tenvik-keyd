/**
 * Tests for the signup endpoint: /api/auth/register.
 *
 * The signup form is a plain HTML form post — it works without
 * JavaScript — so the endpoint reads form-encoded fields. That gives it one
 * way to be called wrongly, and a client that posts JSON is the obvious
 * one.
 *
 * When that happened the parser threw, and an unhandled throw in a route
 * handler is a 500 with an empty body and a stack trace in the log. It read
 * like the server was broken when nothing was wrong with the server. These
 * tests hold the line on the two responses that matter: a malformed body
 * and a missing phone number are both answered with a redirect back to the
 * form, and neither is a 500.
 *
 * The limiter is mocked, so nothing here opens a database connection.
 */
import { describe, it, expect, vi } from "vitest";
import { POST } from "./route";

vi.mock("@/lib/rate-limit", () => ({
  limit: vi.fn(async () => null),
  BUDGETS: {
    register: {
      ip: { limit: 5, windowMs: 60_000 },
      email: { limit: 3, windowMs: 60_000 },
    },
  },
}));

const SIGN_UP = "http://tenvik.test/sign-up";

/** A POST with a form-encoded body, the way the form sends it. */
function postForm(fields: Record<string, string>): Request {
  const body = new URLSearchParams(fields).toString();
  return new Request(SIGN_UP, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
}

describe("/api/auth/register", () => {
  it("answers a body it cannot read with a redirect, not a 500", async () => {
    const res = await POST(
      new Request(SIGN_UP, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ organisation: "Riverside Broadband" }),
      }),
    );

    expect(res.status).toBe(307);
    const location = res.headers.get("location") ?? "";
    expect(location).toContain("/sign-up?error=");
  });

  it("names the missing phone number instead of saying 'fill in every field'", async () => {
    const res = await POST(
      postForm({
        organisation: "Riverside Broadband",
        yourName: "Grace Wanjiru",
        email: "grace@riverside.co.ke",
        password: "Str0ng-Pass-99",
      }),
    );

    expect(res.status).toBe(307);
    const location = res.headers.get("location") ?? "";
    expect(location).toContain("phone");
  });

  it("refuses a registration with no phone number at all", async () => {
    const res = await POST(
      postForm({
        organisation: "Riverside Broadband",
        yourName: "Grace Wanjiru",
        email: "grace@riverside.co.ke",
        password: "Str0ng-Pass-99",
        phone: "   ",
      }),
    );

    expect(res.status).toBe(307);
    expect(res.headers.get("location") ?? "").toContain("/sign-up?error=");
  });
});
