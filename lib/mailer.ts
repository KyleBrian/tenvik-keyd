/**
 * Outbound email.
 *
 * Tenvik sends operator welcome and password-reset email, and supports
 * anything the notification dispatcher is later asked to send by email. It
 * uses the Resend HTTP API directly — no SDK, no dependency, one fetch.
 *
 * THE IMPORTANT PART
 * ------------------
 * When no provider is configured, this does NOT silently succeed. It
 * returns `skipped` with a reason, and the caller records that. A password
 * reset that was never emailed must not look like a password reset that was.
 *
 * In development the link is printed to the server log so the flow can be
 * exercised without a mail provider. That is a development affordance and it
 * says so on the console.
 */

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export type MailResult =
  | { status: "sent"; providerRef: string }
  | { status: "skipped"; reason: string };

const RESEND_ENDPOINT = "https://api.resend.com/emails";

export function mailProviderConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.MAIL_FROM);
}

/** Where support mail comes from. Used as the default sender. */
export function supportEmail(): string {
  return process.env.SUPPORT_EMAIL ?? "care@bknglabs.dev";
}

export function supportPhone(): string {
  return process.env.SUPPORT_PHONE ?? "0758034649";
}

export async function sendMail(message: Mail): Promise<MailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM;

  if (!apiKey || !from) {
    const reason =
      "RESEND_API_KEY and MAIL_FROM are not configured, so no email was sent.";
    console.warn(
      `[mail] skipped to=${message.to} subject="${message.subject}" — ${reason}`,
    );
    return { status: "skipped", reason };
  }

  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error(
        `[mail] provider rejected to=${message.to} status=${response.status} ${detail.slice(0, 300)}`,
      );
      return {
        status: "skipped",
        reason: `The mail provider rejected the message (HTTP ${response.status}).`,
      };
    }

    const body = (await response.json().catch(() => ({}))) as { id?: string };
    return { status: "sent", providerRef: body.id ?? "unknown" };
  } catch (error) {
    const message_ = error instanceof Error ? error.message : String(error);
    console.error(`[mail] failed to=${message.to}: ${message_}`);
    return { status: "skipped", reason: "The mail provider could not be reached." };
  }
}

/**
 * The password reset email.
 *
 * The link carries the raw token. The token is useless without the tenant
 * slug, so the link carries that too — which is what makes it tenant-scoped
 * and not replayable against another operator.
 */
export function operatorAccountCreatedEmail(params: {
  to: string;
  fullName: string;
  organisation: string;
}): Mail {
  return {
    to: params.to,
    subject: `Your ${params.organisation} operator account is ready`,
    text: [
      `Hello ${params.fullName},`,
      "",
      `Your Tenvik operator account for ${params.organisation} is ready.`,
      "Your organisation, administrator access, ledger and starter plans have been set up.",
      "You can now sign in to the Tenvik operator console.",
      "",
      `— Tenvik support, ${supportEmail()} · ${supportPhone()}`,
    ].join("\n"),
  };
}

export function passwordResetEmail(params: {
  to: string;
  fullName?: string;
  resetUrl: string;
  expiresAt: Date;
}): Mail {
  const minutes = Math.max(
    1,
    Math.round((params.expiresAt.getTime() - Date.now()) / 60000),
  );

  const text = [
    `Hello${params.fullName ? ` ${params.fullName}` : ""},`,
    "",
    "Use the link below to set a new Tenvik password.",
    "",
    params.resetUrl,
    "",
    `The link is valid for ${minutes} minutes and can be used once.`,
    "If you did not ask for this, ignore this message — your password has not changed.",
    "",
    `— Tenvik support, ${supportEmail()} · ${supportPhone()}`,
  ].join("\n");

  const html = `
<div style="font-family: ui-sans-serif, system-ui, sans-serif; color:#0C1013; max-width:560px">
  <p style="font-size:13px; letter-spacing:.14em; text-transform:uppercase; color:#8A8F98">Password reset</p>
  <h1 style="font-size:26px; margin:16px 0 8px">Set a new password</h1>
  <p style="font-size:15px; line-height:1.6; color:#5A6470">
    Hello${params.fullName ? ` ${params.fullName}` : ""}, use the button below to set a new
    Tenvik password. It works once and expires in ${minutes} minutes.
  </p>
  <p style="margin:28px 0">
    <a href="${params.resetUrl}"
       style="display:inline-block; background:#1F6F5C; color:#fff; text-decoration:none;
              padding:13px 22px; border-radius:12px; font-size:15px; font-weight:500">
      Set a new password
    </a>
  </p>
  <p style="font-size:13px; color:#8A8F98">
    If the button does not work, paste this into your browser:<br />
    <span style="color:#0C1013">${params.resetUrl}</span>
  </p>
  <p style="font-size:13px; color:#8A8F98; border-top:1px solid #E6E1D6; padding-top:16px; margin-top:28px">
    If you did not ask for this, ignore this message — your password has not changed.<br />
    Tenvik support · ${supportEmail()} · ${supportPhone()}
  </p>
</div>`.trim();

  return {
    to: params.to,
    subject: "Reset your Tenvik password",
    text,
    html,
  };
}
