/**
 * Outbound email.
 *
 * Tenvik sends two kinds of email today: the password reset link, and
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
 * The link carries the raw token. The token is useless without the
 * token hash stored against it, so the link is a single-use secret —
 * which means it is global to the person and carries no tenant. The
 * credential is on the identity, so the reset is too.
 *
 * The same email serves the CLAIM flow, where the person is setting
 * their first password rather than replacing an existing one. The
 * wording differs, because "reset" would be a lie for somebody who has
 * never had one.
 */
export function passwordResetEmail(params: {
  to: string;
  fullName?: string;
  resetUrl: string;
  expiresAt: Date;
  kind?: "reset" | "claim";
}): Mail {
  const minutes = Math.max(
    1,
    Math.round((params.expiresAt.getTime() - Date.now()) / 60000),
  );

  const claim = params.kind === "claim";
  const subject = claim
    ? "Set your Tenvik password"
    : "Reset your Tenvik password";
  const heading = claim ? "Set your password" : "Set a new password";
  const intro = claim
    ? "Your Tenvik account is ready. Choose a password and you are in."
    : "Use the link below to set a new Tenvik password.";

  const text = [
    `Hello${params.fullName ? ` ${params.fullName}` : ""},`,
    "",
    intro,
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
  <p style="font-size:13px; letter-spacing:.14em; text-transform:uppercase; color:#8A8F98">${claim ? "Account setup" : "Password reset"}</p>
  <h1 style="font-size:26px; margin:16px 0 8px">${heading}</h1>
  <p style="font-size:15px; line-height:1.6; color:#5A6470">
    Hello${params.fullName ? ` ${params.fullName}` : ""}, ${intro} It works once and expires in ${minutes} minutes.
  </p>
  <p style="margin:28px 0">
    <a href="${params.resetUrl}"
       style="display:inline-block; background:#1F6F5C; color:#fff; text-decoration:none;
              padding:13px 22px; border-radius:12px; font-size:15px; font-weight:500">
      ${heading}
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
    subject,
    text,
    html,
  };
}

/**
 * The invitation email.
 *
 * The link carries the invitation token. The token IS the secret — the
 * address is only where the link is sent — so the wording says so
 * plainly: anybody with the link can use it, which is why the
 * invitation expires, is single use, and can be revoked.
 */
export function invitationEmail(params: {
  to: string;
  organisationName: string;
  inviterName: string;
  acceptUrl: string;
  role: string;
  expiresAt: Date;
}): Mail {
  const days = Math.max(
    1,
    Math.round((params.expiresAt.getTime() - Date.now()) / 86_400_000),
  );

  const text = [
    `Hello,`,
    "",
    `${params.inviterName} has invited you to join ${params.organisationName} on Tenvik as a ${params.role}.`,
    "",
    params.acceptUrl,
    "",
    `The link works once and expires in ${days} days.`,
    "If you were not expecting this, ignore this message — nothing has changed.",
    "",
    `— Tenvik support, ${supportEmail()} · ${supportPhone()}`,
  ].join("\n");

  const html = `
<div style="font-family: ui-sans-serif, system-ui, sans-serif; color:#0C1013; max-width:560px">
  <p style="font-size:13px; letter-spacing:.14em; text-transform:uppercase; color:#8A8F98">Organisation invitation</p>
  <h1 style="font-size:26px; margin:16px 0 8px">You have been invited to ${params.organisationName}</h1>
  <p style="font-size:15px; line-height:1.6; color:#5A6470">
    ${params.inviterName} invited you to join as a ${params.role}. Sign in, then open the link below to accept.
  </p>
  <p style="margin:28px 0">
    <a href="${params.acceptUrl}"
       style="display:inline-block; background:#1F6F5C; color:#fff; text-decoration:none;
              padding:13px 22px; border-radius:12px; font-size:15px; font-weight:500">
      Accept the invitation
    </a>
  </p>
  <p style="font-size:13px; color:#8A8F98">
    If the button does not work, paste this into your browser:<br />
    <span style="color:#0C1013">${params.acceptUrl}</span>
  </p>
  <p style="font-size:13px; color:#8A8F98; border-top:1px solid #E6E1D6; padding-top:16px; margin-top:28px">
    The link works once and expires in ${days} days. If you were not expecting this, ignore this message.<br />
    Tenvik support · ${supportEmail()} · ${supportPhone()}
  </p>
</div>`.trim();

  return {
    to: params.to,
    subject: `You have been invited to ${params.organisationName} on Tenvik`,
    text,
    html,
  };
}

/**
 * The account confirmation.
 *
 * A signup that signs somebody in and says nothing leaves them with an
 * account they cannot prove they have. If the address they typed was
 * mistyped — one character, and the confirmation never arrives — the
 * account is theirs and nobody knows it exists.
 *
 * So the confirmation says three things: the account exists, it is on
 * THIS address, and here is where to go next. The address is spelled out
 * in full, because the point of the message is to let the reader check
 * it against the address they think they typed.
 *
 * It is a confirmation, not a verification. The platform does not hold
 * the signup up waiting for a link to be clicked — an operator who
 * cannot get into their own console because their mail provider is slow
 * has a worse problem than one with an unverified address — so the
 * account is live and this message confirms it.
 */
export function accountCreatedEmail(params: {
  to: string;
  fullName?: string;
  /** Where the person goes next: create an organisation, or accept one. */
  nextUrl: string;
  /** The organisation they said they were setting up, if they said. */
  organisationName?: string;
}): Mail {
  const greeting = params.fullName ? `Hello ${params.fullName},` : "Hello,";

  const text = [
    greeting,
    "",
    "Your Tenvik account is open.",
    "",
    `It is on ${params.to}.`,
    params.organisationName
      ? `Next, open your organisation — ${params.organisationName} — and connect the routers that serve your subscribers.`
      : "Next, open your organisation and connect the routers that serve your subscribers.",
    "",
    params.nextUrl,
    "",
    "If you did not create this account, tell us and we will close it.",
    "",
    `— Tenvik support, ${supportEmail()} · ${supportPhone()}`,
  ].join("\n");

  const html = `
<div style="font-family: ui-sans-serif, system-ui, sans-serif; color:#0C1013; max-width:560px">
  <p style="font-size:13px; letter-spacing:.14em; text-transform:uppercase; color:#8A8F98">Account confirmation</p>
  <h1 style="font-size:26px; margin:16px 0 8px">Your Tenvik account is open</h1>
  <p style="font-size:15px; line-height:1.6; color:#5A6470">
    ${greeting} your account is on <strong style="color:#0C1013">${params.to}</strong>.
    ${
      params.organisationName
        ? `Next, open <strong style="color:#0C1013">${params.organisationName}</strong> and connect the routers that serve your subscribers.`
        : "Next, open your organisation and connect the routers that serve your subscribers."
    }
  </p>
  <p style="margin:28px 0">
    <a href="${params.nextUrl}"
       style="display:inline-block; background:#1F6F5C; color:#fff; text-decoration:none;
              padding:13px 22px; border-radius:12px; font-size:15px; font-weight:500">
      Open my organisation
    </a>
  </p>
  <p style="font-size:13px; color:#8A8F98">
    If the button does not work, paste this into your browser:<br />
    <span style="color:#0C1013">${params.nextUrl}</span>
  </p>
  <p style="font-size:13px; color:#8A8F98; border-top:1px solid #E6E1D6; padding-top:16px; margin-top:28px">
    If you did not create this account, tell us and we will close it.<br />
    Tenvik support · ${supportEmail()} · ${supportPhone()}
  </p>
</div>`.trim();

  return {
    to: params.to,
    subject: "Your Tenvik account is open",
    text,
    html,
  };
}

/**
 * The email change email.
 *
 * It goes to BOTH the old address and the new one. Somebody who
 * controls only the new address cannot finish the change on their own,
 * and somebody who controls only the old address cannot quietly move
 * the account away from its owner.
 */export function emailChangeEmail(params: {
  to: string;
  fullName?: string;
  currentEmail: string;
  nextEmail: string;
  confirmUrl: string;
  expiresAt: Date;
  mailbox: "current" | "new";
}): Mail {
  const minutes = Math.max(
    1,
    Math.round((params.expiresAt.getTime() - Date.now()) / 60000),
  );
  const currentMailbox = params.mailbox === "current";
  const subject = currentMailbox
    ? "Approve the email change on your Tenvik account"
    : "Verify your new Tenvik email address";
  const heading = currentMailbox
    ? "Approve this email change"
    : "Verify your new email address";
  const instruction = currentMailbox
    ? "Confirm that you approve moving your Tenvik account away from this address."
    : "Confirm that you can receive email at this new address.";

  const text = [
    `Hello${params.fullName ? ` ${params.fullName}` : ""},`,
    "",
    `A request was made to change your Tenvik account email from ${params.currentEmail} to ${params.nextEmail}.`,
    instruction,
    "",
    params.confirmUrl,
    "",
    `This link expires in ${minutes} minutes and can be used once.`,
    "The email address will not change until BOTH the current and new addresses have independently confirmed.",
    "If you did not request this, ignore this message. Your account email has not changed.",
    "",
    `— Tenvik support, ${supportEmail()} · ${supportPhone()}`,
  ].join("\\n");

  const html = `
<div style="font-family: ui-sans-serif, system-ui, sans-serif; color:#0C1013; max-width:560px">
  <p style="font-size:13px; letter-spacing:.14em; text-transform:uppercase; color:#8A8F98">Email address security</p>
  <h1 style="font-size:26px; margin:16px 0 8px">${heading}</h1>
  <p style="font-size:15px; line-height:1.6; color:#5A6470">
    A request was made to change your Tenvik account email from
    <strong>${params.currentEmail}</strong> to <strong>${params.nextEmail}</strong>.
    ${instruction}
  </p>
  <p style="margin:28px 0">
    <a href="${params.confirmUrl}"
       style="display:inline-block; background:#1F6F5C; color:#fff; text-decoration:none;
              padding:13px 22px; border-radius:12px; font-size:15px; font-weight:500">
      ${heading}
    </a>
  </p>
  <p style="font-size:13px; color:#8A8F98">
    The link expires in ${minutes} minutes. Both addresses must confirm before the change takes effect.
  </p>
  <p style="font-size:13px; color:#8A8F98; border-top:1px solid #E6E1D6; padding-top:16px; margin-top:28px">
    If you did not request this, ignore this message. Your account email has not changed.<br />
    Tenvik support · ${supportEmail()} · ${supportPhone()}
  </p>
</div>`.trim();

  return { to: params.to, subject, text, html };
}
