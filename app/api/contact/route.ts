import { json } from "@/lib/http";
import { getPrisma } from "@/lib/db";
import { validateLead, type LeadInput } from "@/lib/leads";
import { limit, BUDGETS } from "@/lib/rate-limit";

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
 * The limiter for this endpoint is the SHARED one now, not a private
 * in-process counter.
 *
 * The private counter was per-process, so on a deployment with more than
 * one instance the effective limit was five times the window per instance.
 * That is exactly the "it works on my machine" failure the rest of this
 * platform was written to avoid: a limit that holds on one box and does
 * not hold on three.
 *
 * The shared limiter counts against the caller's address, in Postgres when
 * a database is configured, so every instance sees the same count.
 */

export async function POST(request: Request) {
  const limited = await limit(request, BUDGETS.contact, {});
  if (limited) return limited;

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
