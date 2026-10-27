import { json } from "@/lib/http";
import { getPrisma } from "@/lib/db";
import { validateLead, type LeadInput } from "@/lib/leads";

export const dynamic = "force-dynamic";

/**
 * Contact form.
 *
 * Writes to the `leads` table in the platform's own database, so an enquiry
 * is a record rather than a message forwarded to a personal inbox and lost.
 *
 * The application role is granted INSERT on that table and nothing else, so
 * this endpoint can accept an enquiry without being able to read the list of
 * them.
 */

/**
 * A very small in-process rate limiter.
 *
 * It is per-process, so it does not survive a restart and does not
 * coordinate between instances. For a self-hosted single-instance platform
 * that is enough to stop a script hammering the form; it is not a
 * substitute for a rate limiter at the edge, and it is not claimed to be one.
 */
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 5;
const hits = new Map<string, number[]>();

function rateLimited(key: string): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((at) => now - at < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);

  // Keep the map from growing without bound.
  if (hits.size > 5000) {
    for (const [k, v] of hits) {
      if (v.every((at) => now - at >= WINDOW_MS)) hits.delete(k);
    }
  }
  return false;
}

function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  return request.headers.get("x-real-ip") ?? "unknown";
}

export async function POST(request: Request) {
  const key = clientKey(request);
  if (rateLimited(key)) {
    return json(
      { error: "Too many enquiries from this address. Try again shortly." },
      { status: 429 },
    );
  }

  let body: LeadInput;
  try {
    body = (await request.json()) as LeadInput;
  } catch {
    return json({ error: "That request was not valid JSON." }, { status: 400 });
  }

  const validation = validateLead(body ?? {});
  if (!validation.ok) {
    return json({ error: validation.error }, { status: 400 });
  }

  try {
    const prisma = getPrisma();
    await prisma.lead.create({
      data: {
        name: validation.value.name,
        email: validation.value.email,
        company: validation.value.company,
        phone: validation.value.phone,
        subscriberCount: validation.value.subscriberCount,
        message: validation.value.message,
        source: "website",
      },
    });
  } catch (error) {
    console.error("[contact] failed to record lead", error);
    return json(
      { error: "Something went wrong recording that. Please try again." },
      { status: 500 },
    );
  }

  return json({ ok: true }, { status: 201 });
}
