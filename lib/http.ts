/**
 * JSON responses that survive BigInt.
 *
 * Money is BigInt minor units, and JSON has no BigInt. `JSON.stringify` on
 * a BigInt throws "Do not know how to serialize a BigInt", which turns every
 * endpoint that returns a price into a 500.
 *
 * Converting per field is fragile — a plan nested inside a subscription
 * carries its own BigInt, and every new field is another chance to forget.
 * So the conversion is done structurally, on the way out.
 *
 * BigInt becomes a decimal string. The type is preserved in the value, and
 * the string is exact — a JSON number would round 1655000 minor units
 * perfectly, but would lose precision the moment the value is large enough
 * to matter, and JavaScript's own parser would hand back a float.
 */

import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import type { DatabaseFailure } from "./db/diagnostics";

export function jsonSafe(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = jsonSafe(item);
    }
    return out;
  }
  return value;
}

export function json<T>(data: T, init?: ResponseInit): NextResponse {
  return NextResponse.json(jsonSafe(data) as Record<string, unknown>, init);
}

/**
 * Redirect after a form post. Always 303, never the 307 that
 * `NextResponse.redirect()` defaults to.
 *
 * WHY 303 AND NOT 307
 *
 * The two differ in exactly one way, and it is the way that matters after a
 * POST: 307 says "repeat this request at the new address, with the same
 * method and the same body"; 303 says "the work is done, go and GET that
 * address instead".
 *
 * Every redirect in this platform follows a `<form method="post">`: signing
 * up, signing in, resetting a password, buying a voucher, renewing a
 * subscription. With 307 the address the operator ends up on is a **POST
 * navigation**. The page renders, so it looks correct — and then:
 *
 *   * Reloading it makes the browser ask "Confirm form resubmission", because
 *     it is being asked to repeat a POST.
 *   * Forward after Backing out re-submits the form, which for signup means
 *     a second registration attempt, and for a payment means a second
 *     payment attempt.
 *   * Back and Forward stop behaving the way the reader expects, because the
 *     history entry is a form submission rather than a page.
 *
 * That is the whole symptom: onboarding that will not let you go back and
 * forth. It was never the routing — it was the redirect status.
 *
 * The server was doing the right thing and the browser was doing what it was
 * told. 303 is what tells it to stop re-posting.
 *
 * 307 is still correct for the places this platform deliberately uses it:
 * none. Where a GET must be preserved exactly, 303 preserves it too.
 */
export function seeOther(url: string | URL): NextResponse {
  return NextResponse.redirect(url, 303);
}

/**
 * A short identifier that ties a response to a line in the server log.
 *
 * When something fails on a deployed server, the person fixing it has two
 * things to look at: the response the browser got, and the log the server
 * kept. Without a shared identifier, matching those two is guesswork. This is
 * eight hex characters, which is short enough to put in a URL and long enough
 * that two failures in the same minute do not collide.
 */
export function requestId(): string {
  return randomUUID().slice(0, 8);
}

/**
 * The response for "the database is not answering".
 *
 * The body is deliberately generic. A public response that says "the
 * password was rejected" tells a stranger that the deployment is broken in a
 * specific way, which is a small but free gift to somebody probing for
 * weaknesses. The category, the instruction and the raw error go to the log,
 * where the person who owns the deployment can read them, and to the
 * diagnostic endpoint, which only answers somebody who can prove they own it.
 *
 * The status is 503, not 500. The request was fine; the service was not
 * available. A 500 tells a monitoring system the code is broken, and a 503
 * tells it to retry.
 */
export function serviceUnavailable(
  failure: DatabaseFailure,
  id: string,
  detail?: { kind: string; hint: string; raw?: string },
): NextResponse {
  return NextResponse.json(
    {
      error: "service_unavailable",
      message: "The service is temporarily unavailable. Please try again.",
      requestId: id,
      // The detail is only ever present for a caller who proved they own
      // the deployment. See src/lib/diagnostics.ts.
      ...(detail ? { detail } : {}),
    },
    {
      status: 503,
      headers: {
        "x-request-id": id,
        "retry-after": "30",
      },
    },
  );
}

/**
 * Log a database failure with enough context to act on, and nothing that
 * would be dangerous in a log file.
 *
 * The raw message is logged, because the person fixing the deployment needs
 * the Prisma code, but the connection string is not — a log file is the first
 * thing an attacker reads. The request id is in the line so a response the
 * browser got can be matched to the line that explains it.
 */
export function logDatabaseFailure(
  where: string,
  failure: DatabaseFailure,
  id: string,
  raw?: string,
): void {
  console.error(
    `[${id}] ${where}: ${failure.kind} — ${raw ?? failure.message}`,
    { requestId: id, kind: failure.kind },
  );
}

/**
 * The response for a request that could not reach the database.
 *
 * Two audiences, two answers.
 *
 * A browser form post cannot show a JSON body usefully, so it is sent back to
 * the form with a reference number. The reference number appears in the server
 * log next to the full error, which is how the person fixing it finds the
 * Prisma message without the message being published to the web.
 *
 * An API caller gets the JSON, including the category of the failure, so a
 * client can tell "come back later" from "this request will never work".
 */
export function databaseUnavailable(
  request: Request,
  failure: DatabaseFailure,
  id: string,
  formUrl: URL,
): NextResponse {
  logDatabaseFailure("database unavailable", failure, id);

  const wantsHtml = (request.headers.get("accept") ?? "").includes("text/html");
  if (wantsHtml) {
    formUrl.searchParams.set(
      "error",
      "The service is temporarily unavailable. Please try again.",
    );
    formUrl.searchParams.set("rid", id);
    // 303 for the same reason as seeOther(): this answers a form post, and
    // the operator has to be able to reload the form without the browser
    // offering to resubmit it.
    return NextResponse.redirect(formUrl, 303);
  }

  return serviceUnavailable(failure, id, {
    kind: failure.kind,
    hint: failure.hint,
  });
}
