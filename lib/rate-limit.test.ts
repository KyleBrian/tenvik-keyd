/**
 * Tests for the rate limiter.
 *
 * The one that matters here is the last one.
 *
 * The counters live in the same database as the rest of the platform, so
 * a database outage takes them down with it. The limiter must not turn
 * that outage into "every endpoint answers 500 with an empty body" —
 * the platform goes to a lot of trouble to explain a database outage
 * properly, and the limiter was taking that away.
 */
import { describe, it, expect, afterEach } from "vitest";
import {
  enforce,
  limitKey,
  setRateLimitStore,
  type RateLimitResult,
} from "./rate-limit";

/** A request, with the headers the limiter reads. */
function request(ip = "203.0.113.7"): Request {
  return new Request("https://isp.example/api/auth/register", {
    method: "POST",
    headers: {
      "x-forwarded-for": ip,
      "content-type": "application/json",
    },
  });
}

afterEach(() => {
  setRateLimitStore(null);
});

describe("the key a request is counted against", () => {
  it("is the same for the same parts and different for different parts", () => {
    const a = limitKey("ip", { ip: "203.0.113.7" });
    const b = limitKey("ip", { ip: "203.0.113.7" });
    const c = limitKey("ip", { ip: "203.0.113.8" });

    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("ignores the parts that are not there", () => {
    expect(limitKey("ip", { ip: "203.0.113.7", account: null })).toBe(
      limitKey("ip", { ip: "203.0.113.7" }),
    );
  });
});

describe("a store that works", () => {
  it("counts and refuses once the budget is spent", async () => {
    let count = 0;
    setRateLimitStore({
      async reset(): Promise<void> {},
      async hit(): Promise<RateLimitResult> {
        count += 1;
        return {
          allowed: count <= 2,
          remaining: Math.max(0, 2 - count),
          resetAt: Date.now() + 60_000,
          limit: 2,
        };
      },
    });

    const budgets = { ip: { limit: 2, windowMs: 60_000 } } as const;

    const first = await enforce(budgets, { request: request() });
    const second = await enforce(budgets, { request: request() });
    const third = await enforce(budgets, { request: request() });

    expect(first.allowed).toBe(true);
    expect(second.allowed).toBe(true);
    expect(third.allowed).toBe(false);
  });
});

describe("a store whose database is down", () => {
  it("lets the request through instead of failing it", async () => {
    setRateLimitStore({
      async reset(): Promise<void> {},
      async hit(): Promise<RateLimitResult> {
        throw new Error("Authentication failed against database server");
      },
    });

    const budgets = { ip: { limit: 5, windowMs: 60_000 } } as const;

    // The limiter's storage is broken. The request must still be allowed
    // through, so that the endpoint's own database call is the thing
    // that reports the outage — with the explanation and the reference
    // number — instead of this throwing its own error.
    const outcome = await enforce(budgets, { request: request() });

    expect(outcome.allowed).toBe(true);
    expect(outcome.remaining).toBe(5);
    expect(outcome.limit).toBe(5);
  });

  it("does not let one broken budget hide the others", async () => {
    let calls = 0;
    setRateLimitStore({
      async reset(): Promise<void> {},
      async hit(): Promise<RateLimitResult> {
        calls += 1;
        if (calls === 1) throw new Error("the counter is unreachable");
        return {
          allowed: true,
          remaining: 9,
          resetAt: Date.now() + 60_000,
          limit: 10,
        };
      },
    });

    const budgets = {
      ip: { limit: 5, windowMs: 60_000 },
      email: { limit: 10, windowMs: 60_000 },
    } as const;

    const outcome = await enforce(budgets, {
      request: request(),
      email: "someone@example.com",
    });

    expect(calls).toBe(2);
    expect(outcome.allowed).toBe(true);
  });
});
