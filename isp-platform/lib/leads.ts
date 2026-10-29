/**
 * Lead validation.
 *
 * The contact form is the only endpoint on the public site that writes
 * anything, so it is validated here rather than inline in the route handler.
 * The rules are deliberately boring: bounded lengths, one email shape, and a
 * message with a floor, because a form that accepts an empty message produces
 * a queue of unusable enquiries.
 */

export interface LeadInput {
  name?: string;
  email?: string;
  company?: string;
  phone?: string;
  subscriberCount?: string;
  message?: string;
}

export interface ValidatedLead {
  name: string | null;
  email: string;
  company: string | null;
  phone: string | null;
  subscriberCount: string | null;
  message: string;
}

// Deliberately permissive. The goal is to catch typos and obvious abuse, not
// to adjudicate RFC 5322.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const LIMITS = {
  name: 120,
  company: 160,
  phone: 40,
  subscriberCount: 60,
  message: 4000,
} as const;

export type LeadValidation =
  | { ok: true; value: ValidatedLead }
  | { ok: false; error: string };

function trim(value: string | undefined, max: number): string | null {
  if (value === undefined) return null;
  const cleaned = value.trim();
  if (cleaned.length === 0) return null;
  return cleaned.slice(0, max);
}

export function validateLead(input: LeadInput): LeadValidation {
  const email = (input.email ?? "").trim().toLowerCase();

  if (!email) {
    return { ok: false, error: "An email address is required." };
  }
  if (email.length > 254 || !EMAIL.test(email)) {
    return { ok: false, error: "That email address does not look right." };
  }

  const message = (input.message ?? "").trim();
  if (!message) {
    return { ok: false, error: "Tell us what is not working in your billing." };
  }
  if (message.length < 10) {
    return {
      ok: false,
      error: "A little more detail, please — at least ten characters.",
    };
  }
  if (message.length > LIMITS.message) {
    return {
      ok: false,
      error: `That message is longer than ${LIMITS.message} characters.`,
    };
  }

  const phone = trim(input.phone, LIMITS.phone);
  if (phone && !/^[0-9+()\-\s]{6,40}$/.test(phone)) {
    return { ok: false, error: "That phone number does not look right." };
  }

  const subscriberCount = trim(input.subscriberCount, LIMITS.subscriberCount);
  if (subscriberCount && !/^[0-9,\s.kK+\-–—up to]{1,60}$/.test(subscriberCount)) {
    return {
      ok: false,
      error: "Subscriber count should be a number, or a range like '500-1000'.",
    };
  }

  return {
    ok: true,
    value: {
      name: trim(input.name, LIMITS.name),
      email,
      company: trim(input.company, LIMITS.company),
      phone,
      subscriberCount,
      message,
    },
  };
}
