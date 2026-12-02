import type { TokenPurpose } from "@/lib/auth/tokens";

export type EmailChangePayload = {
  changeId: string;
  currentEmail: string;
  nextEmail: string;
};

/** Parse and validate the immutable payload shared by one old/new proof pair. */
export function parseEmailChangePayload(value: string | null): EmailChangePayload | null {
  if (!value) return null;

  try {
    const parsed = JSON.parse(value) as Partial<EmailChangePayload>;
    if (
      typeof parsed.changeId !== "string" ||
      parsed.changeId.length < 16 ||
      typeof parsed.currentEmail !== "string" ||
      typeof parsed.nextEmail !== "string"
    ) return null;

    const currentEmail = parsed.currentEmail.trim().toLowerCase();
    const nextEmail = parsed.nextEmail.trim().toLowerCase();
    if (
      !currentEmail.includes("@") ||
      !nextEmail.includes("@") ||
      currentEmail === nextEmail
    ) return null;

    return { changeId: parsed.changeId, currentEmail, nextEmail };
  } catch {
    return null;
  }
}

export function otherEmailChangePurpose(
  purpose: Extract<TokenPurpose, "change_email_old" | "change_email_new">,
): Extract<TokenPurpose, "change_email_old" | "change_email_new"> {
  return purpose === "change_email_old" ? "change_email_new" : "change_email_old";
}
