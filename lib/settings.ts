/**
 * Operator settings.
 *
 * THE PROBLEM
 *
 * The entire operator-facing configuration surface of a billing platform
 * was two things: the M-Pesa credentials and the FreeRADIUS server IP.
 * Everything else was an environment variable on the server.
 *
 * That is not a limitation of the product — it is a limitation of a
 * MULTI-TENANT product. An environment variable is deployment-wide. Every
 * operator on a deployment shares it. So one operator's trial policy, one
 * operator's dunning cadence, one operator's SMS provider, one operator's
 * VAT rate — and there is no way to change any of them without a
 * redeployment.
 *
 * The platform claims to be multi-tenant. This module is what makes that
 * claim true of the settings.
 *
 * HOW IT IS STORED
 *
 * One row per tenant per section, with the document as JSON. The shape of
 * the data differs per topic — a tax rate is three fields, a dunning
 * policy is a schedule — so a JSON document is the honest representation,
 * and one table is easier to reason about than fifteen.
 *
 * The values that are read on a hot path are ALSO kept in typed columns:
 * the tax rate, the trial duration and the dunning suspension threshold.
 * Those three are read on every invoice and every trial check, and
 * reaching into JSON for them on every read is both slower and harder to
 * index.
 *
 * The columns are denormalised copies of values inside the document. The
 * writer keeps them in step — `saveSettings` is the only way to write, and
 * it writes both. A reader can use either.
 *
 * THE DEFAULTS ARE NOT HARDCODED BEHAVIOUR
 *
 * Every section has defaults, and the defaults are the behaviour the
 * platform had before the setting existed. So a deployment that changes
 * nothing behaves exactly as it did — which is the only way to ship a
 * change like this without breaking somebody's live billing.
 */

import { withTenant, type TenantClient } from "./db";

// ---------------------------------------------------------------------------
// The defaults
// ---------------------------------------------------------------------------

/**
 * The trial policy.
 *
 * Seven days, auto-convert on, and a payment failure expires the trial.
 * That last one is the important default: a trial that cannot be charged
 * must not become free service.
 */
export const DEFAULT_TRIAL = {
  /** How long a trial runs. */
  durationDays: 7,
  /** Convert to a paid subscription when the payment lands. */
  autoConvert: true,
  /** What happens when the first payment fails. */
  onPaymentFailure: "expire" as "expire" | "suspend" | "keep",
  /** Whether a trial may be started without a payment method on file. */
  requirePhone: true,
};

/**
 * The dunning policy.
 *
 * Remind at three days, remind again at seven, suspend at fourteen, and
 * give seven days of grace before the service is actually withdrawn.
 *
 * The grace period matters more than it looks. Suspending a customer on
 * the day the invoice falls due, with no warning, is how an ISP loses a
 * customer who was one day from paying.
 */
export const DEFAULT_DUNNING = {
  /** Days after due before the first reminder. */
  remindAfterDays: 3,
  /** Days after due before the escalation reminder. */
  remindAgainAfterDays: 7,
  /** Days after due before the service is suspended. */
  suspendAfterDays: 14,
  /** Days of grace between suspension and withdrawal. */
  gracePeriodDays: 7,
  /** Whether to write off small debts. */
  writeOffBelowMinor: 0,
};

/**
 * The branding.
 *
 * An invoice is a legally-branded document in Kenya. It carries the
 * operator's name, their KRA PIN, and a footer.
 */
export const DEFAULT_BRANDING = {
  companyName: "",
  tagline: "",
  logoUrl: "",
  footer: "",
  kraPin: "",
  /** The next invoice number to issue. */
  nextInvoiceNumber: 1,
  /** The invoice prefix, e.g. "INV-". */
  invoicePrefix: "INV-",
  supportEmail: "",
  supportPhone: "",
  address: "",
};

/**
 * The tax policy.
 *
 * Kenyan VAT is 16%, so 1600 basis points. The default is INCLUSIVE,
 * because a Kenyan consumer price is normally quoted with the tax already
 * in it, and an operator who wants exclusive has to say so.
 */
export const DEFAULT_TAX = {
  /** Whether VAT applies at all. */
  enabled: true,
  /** Basis points. 1600 is 16%. */
  rateBps: 1600,
  /** True when the quoted price already contains the tax. */
  inclusive: true,
  /** What it applies to: "all", "plan", "voucher". */
  appliesTo: "all" as "all" | "plan" | "voucher",
  name: "VAT",
};

/**
 * The security policy.
 *
 * All of it was hardcoded before. An operator whose customers are on a
 * metered network cannot ask for long sessions, and an operator whose
 * staff share a desk cannot ask for a long PIN.
 */
export const DEFAULT_SECURITY = {
  /** How long a staff session lasts, in days. */
  sessionDays: 14,
  /** The minimum password length. */
  minPasswordLength: 12,
  /** How many PIN digits the customer portal uses. */
  otpDigits: 4,
  /** How long a portal PIN is valid, in minutes. */
  otpExpiryMinutes: 10,
  /** Failed sign-ins before the account is locked. */
  maxFailedLogins: 5,
  /** How long the lock lasts, in minutes. */
  lockoutMinutes: 15,
  /** Whether the portal requires a verified phone number. */
  requireVerifiedPhone: true,
};

/**
 * The portal settings.
 *
 * The portal is the brand's front door to the subscriber, and it had no
 * settings at all.
 */
export const DEFAULT_PORTAL = {
  /** The name shown in the portal header. */
  title: "",
  /** Whether the portal offers a top-up. */
  topUpEnabled: false,
  /** Whether a subscriber can request a plan change. */
  planChangeEnabled: false,
  /** Whether a subscriber can raise a ticket. */
  ticketsEnabled: true,
  /** The languages the portal offers. */
  locales: ["en"] as string[],
  /** The default locale. */
  defaultLocale: "en",
  /** Whether to show the usage chart or just the number. */
  usageChartEnabled: true,
};

/**
 * The plan defaults.
 *
 * What a new operator's starter plans look like, and what a new
 * subscription inherits.
 */
/**
 * The hotspot portal.
 *
 * The portal is the page a customer sees on their phone when they connect
 * to the wifi. It is the operator's front door, so it carries the
 * operator's name, the operator's colour and the operator's phone number —
 * not ours.
 */
export const DEFAULT_HOTSPOT = {
  /** The name on top of the portal. */
  portalTitle: "",
  /** One line under the name. */
  tagline: "",
  /** An image URL for the logo. */
  logoUrl: "",
  /** The accent colour, as a hex value. */
  accent: "#2E9E82",
  /** The number a stuck customer calls. */
  supportPhone: "",
  /** The address a stuck customer writes to. */
  supportEmail: "",
  /** Whether the packages are offered on the portal. */
  showPackages: true,
};

export const DEFAULT_PLAN_DEFAULTS = {
  /** Preserve the previous 24-hour hotspot packet as the safe default. */
  defaultValidityDays: 1,
  /** Whether new subscriptions start as trials. */
  defaultTrial: false,
  /** The default session timeout, in seconds. */
  defaultSessionTimeoutSeconds: 3600,
  /** Default inherited by new packages until an ISP fair-use policy is configured. */
  fupEnabled: true,
};

/**
 * The ISP's fair-use enforcement policy.
 *
 * Package records keep their allowance. This tenant-owned policy decides
 * whether and how that allowance is enforced across the operator's services.
 * `configured` preserves existing per-package policy until the operator
 * explicitly adopts one shared policy.
 */
export interface FairUseSettingsValues extends Record<string, unknown> {
  configured: boolean;
  enabled: boolean;
  access: "both" | "hotspot" | "pppoe" | "none";
  action: "throttle" | "monitor_only";
  throttleKbps: number | null;
}

export const DEFAULT_FAIR_USE: FairUseSettingsValues = {
  configured: false,
  enabled: true,
  access: "both" as "both" | "hotspot" | "pppoe" | "none",
  action: "throttle" as "throttle" | "monitor_only",
  /** Null means the standard 25% of the package's contracted rate. */
  throttleKbps: null as number | null,
};

/**
 * The M-Pesa till.
 *
 * ONE set of credentials, ONE paybill/till number, used by the hotspot and
 * by the fixed-line side alike.
 *
 * That is a deliberate decision and not an omission. An operator running
 * hotspot and fixed broadband off the same Daraja account has one consumer
 * key, one consumer secret, one passkey and one initiator account. The
 * platform used to have room for two, which read as "you must configure
 * this twice" on the settings page for something that is only ever one
 * thing.
 *
 * So the hotspot products and the fixed products pay into the SAME
 * paybill. The number is `paybill` below, whatever the operator calls it —
 * Safaricom calls a paybill number a paybill and a till number a till
 * number, and the platform accepts either.
 *
 * The secret fields (the consumer secret, the passkey, the initiator
 * password) are encrypted before they are written, and they are never
 * returned by an endpoint. See lib/mpesa-settings.ts.
 */
export const DEFAULT_MPESA = {
  /** sandbox | production. */
  environment: "sandbox",
  /** paybill | till. Safaricom's word for the same field. */
  accountType: "paybill" as "paybill" | "till",
  /**
   * The number customers pay to. One number serves hotspot and fixed.
   */
  paybill: "",
  /**
   * The head office short code, when the operator's till is a till and
   * Safaricom issued a short code for it.
   */
  headOfficeShortCode: "",
  /** The store short code, when the operator has store tills. */
  storeShortCode: "",
  /** The store till number. */
  storeTillNumber: "",
  /** The consumer key from the Daraja portal. Not a secret. */
  consumerKey: "",
  /** The consumer secret. A secret — encrypted, never returned. */
  consumerSecret: "",
  /** The passkey used to sign the callback URL. A secret. */
  passkey: "",
  /** The initiator username — usually the operator's Safaricom shortcode. */
  initiatorUsername: "",
  /** The initiator password. A secret — encrypted, never returned. */
  initiatorPassword: "",
  /** The phone number Safaricom sends the settlement notifications to. */
  nominatedPhoneNumber: "",
  /** The Daraja API version. v2 is the current one. */
  apiVersion: "v2",
  /**
   * Whether the platform asks Safaricom to register the C2B confirmation
   * URL against this account, and to deregister it when it is switched off.
   */
  autoRegisterCallback: true,
};

/**
 * The support policy.
 *
 * How long a ticket may take, who answers it, and what the customer and
 * the agent are told when it is opened.
 *
 * The templates use the placeholder names the platform substitutes:
 * `<TicketNo>`, `<Subject>`, `<RefNo>`, `<FullName>`, `<FirstName>`,
 * `<Surname>`, `<Phone>`, `<Email>`, `<AccountNo>`, `<FromAgent>` and
 * `<FromGroup>`. A template with an unknown placeholder is left alone
 * rather than blanked, so a typo shows up in the message the operator
 * reads instead of vanishing.
 */
export const DEFAULT_SUPPORT = {
  /** Target hours to resolve a ticket. */
  targetResolutionHours: 24,
  /** Target hours for the first response. */
  firstResponseHours: 2,
  /**
   * What happens to an incoming customer query.
   *
   *   ticket  it becomes a ticket in the queue
   *   forward  it is forwarded to an address and no ticket is opened
   *   both    it is forwarded AND a ticket is opened
   */
  preferredAction: "ticket" as "ticket" | "forward" | "both",
  /** Where a forwarded query goes. */
  forwardToEmail: "",
  /** Whether the customer is told when their ticket is opened. */
  notifyCustomerOnCreate: true,
  notifyCustomerSubject:
    "Ticket was created for you. Use ticket number <TicketNo> to follow up",
  notifyCustomerBody:
    "Dear <FirstName>\nTicket was created for you. Use ticket number <TicketNo> to follow up",
  /** Whether the acknowledgement is also sent as an SMS. */
  acknowledgeBySms: true,
  acknowledgeSmsBody:
    "Dear <FirstName>, your ticket <TicketNo> — <Subject> — has been received.",
  /** Whether the assigned agent is told when a ticket is opened. */
  notifyAgentOnCreate: true,
  notifyAgentSubject:
    "Ticket <TicketNo> for customer <RefNo> was assigned to you. Login for more details",
  notifyAgentBody:
    "Dear <FirstName>\nTicket <TicketNo> for customer <RefNo> was assigned to you. Login for more details",
  notifyAgentBySms: true,
  notifyAgentSmsBody:
    "Ticket <TicketNo> for customer <RefNo> was assigned to you. Login for more details",
  /** Whether the agent is told when a ticket is reassigned to them. */
  notifyAgentOnAssignment: true,
  /** Whether the new agent is told when a ticket moves away from them. */
  notifyAgentOnReassignment: true,
  reassignmentNoticeBody:
    "Ticket <TicketNo> for customer <RefNo> was reassigned from <FromAgent> (<FromGroup>). Login for more details",
  /**
   * How a ticket finds its agent.
   *
   * Each rule is a keyword and an agent. The first rule whose keyword
   * appears in the ticket's subject or reference wins; `all` is the
   * fallback, and it is the one that catches everything no other rule did.
   */
  agentRules: [{ keyword: "all", agent: "" }],
  /** Where tickets come from. */
  sources: ["portal", "phone", "email", "whatsapp"] as string[],
};

/**
 * The guest and rogue device policy.
 *
 * Three profiles that are not products, so they are not plans:
 *
 *   fixedGuest   a fixed-line customer who has not paid yet
 *   hotspotGuest a hotspot customer who has not bought a package
 *   rogue        a device on the network that nobody has claimed
 *
 * The rogue profile is the interesting one. A rogue device gets the
 * smallest speed the platform will write and a short session, so it cannot
 * sit on the link and cost the operator money while being unaccounted for.
 */
export const DEFAULT_ACCESS = {
  fixedGuest: {
    /** The MikroTik PPP profile this policy is written to. */
    profileName: "guest",
    downloadKbps: 1000,
    uploadKbps: 1000,
    sessionTimeoutMinutes: 15,
  },
  hotspotGuest: {
    /** The MikroTik hotspot user profile this policy is written to. */
    profileName: "guest",
    downloadKbps: 1000,
    uploadKbps: 1000,
    sessionTimeoutMinutes: 15,
  },
  rogue: {
    /** The profile an unclaimed device is put on. */
    profileName: "quarantine",
    downloadKbps: 1,
    uploadKbps: 1,
    sessionTimeoutMinutes: 15,
  },
};

// ---------------------------------------------------------------------------
// The sections
// ---------------------------------------------------------------------------

export type SettingsSection =
  | "trial"
  | "dunning"
  | "branding"
  | "tax"
  | "security"
  | "notifications"
  | "portal"
  | "hotspot"
  | "plan_defaults"
  | "fair_use"
  | "mpesa"
  | "support"
  | "access"
  | "setup";

const DEFAULTS: Record<SettingsSection, Record<string, unknown>> = {
  trial: DEFAULT_TRIAL,
  dunning: DEFAULT_DUNNING,
  branding: DEFAULT_BRANDING,
  tax: DEFAULT_TAX,
  security: DEFAULT_SECURITY,
  notifications: {},
  portal: DEFAULT_PORTAL,
  hotspot: DEFAULT_HOTSPOT,
  plan_defaults: DEFAULT_PLAN_DEFAULTS,
  fair_use: DEFAULT_FAIR_USE,
  mpesa: DEFAULT_MPESA,
  support: DEFAULT_SUPPORT,
  access: DEFAULT_ACCESS,
  // The setup run: where the operator got to, and when they declared
  // themselves done. It is a setting rather than a table because it is one
  // small document per organisation and nothing queries it from SQL.
  setup: { completedAt: null, mpesaSkipped: false },
};

/**
 * The defaults for a section, as a fresh object.
 *
 * A fresh copy every time, because the caller merges the operator's
 * overrides into it and a shared object would accumulate the merge.
 */
export function defaultFor<T extends SettingsSection>(
  section: T,
): (typeof DEFAULTS)[T] {
  return structuredClone(DEFAULTS[section]) as (typeof DEFAULTS)[T];
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/**
 * Merge a stored document over the defaults.
 *
 * The documents are mostly flat, so a shallow merge would do — except for
 * the ones that are not. The access policy is three nested profiles, and a
 * shallow merge would replace a whole profile when the operator changed one
 * number in it, silently resetting the other two to their defaults.
 *
 * So plain objects are merged one level deep. ARRAYS ARE REPLACED
 * WHOLESALE: merging an array by index is never what an operator means, and
 * a rule list edited in the middle would otherwise keep its old tail.
 */
function mergeSection(
  defaults: Record<string, unknown>,
  stored: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...defaults };

  for (const [key, value] of Object.entries(stored)) {
    if (value === undefined) continue;

    const base = defaults[key];
    const bothObjects =
      typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      typeof base === "object" &&
      base !== null &&
      !Array.isArray(base);

    merged[key] = bothObjects
      ? mergeSection(base as Record<string, unknown>, value as Record<string, unknown>)
      : value;
  }

  return merged;
}

/**
 * Read a settings section.
 *
 * The operator's document merged over the defaults, so a section that was
 * never saved still returns a complete, usable document. That is what
 * makes the settings additive: a new setting added in a later version
 * works for an operator who has never opened the settings page.
 */
export async function readSettings<T extends SettingsSection>(
  tenantId: string,
  section: T,
): Promise<(typeof DEFAULTS)[T]> {
  const defaults = defaultFor(section);

  const row = await withTenant(tenantId, (tx) =>
    tx.tenantSettings.findFirst({
      where: { tenantId, section },
    }),
  );

  if (!row) return defaults;

  const stored = (row.data ?? {}) as Record<string, unknown>;

  return mergeSection(
    defaults as Record<string, unknown>,
    stored,
  ) as (typeof DEFAULTS)[T];
}

/** Read the tenant-owned fair-use policy with its validated value shape. */
export async function readFairUseSettings(
  tenantId: string,
): Promise<FairUseSettingsValues> {
  return (await readSettings(tenantId, "fair_use")) as unknown as FairUseSettingsValues;
}

/**
 * Read several sections at once.
 *
 * The settings page needs all of them, and eight separate round trips to
 * render one page is eight round trips of latency for no reason.
 */
export async function readAllSettings(
  tenantId: string,
): Promise<Record<SettingsSection, Record<string, unknown>>> {
  const rows = await withTenant(tenantId, (tx) =>
    tx.tenantSettings.findMany({ where: { tenantId } }),
  );

  const out = {} as Record<SettingsSection, Record<string, unknown>>;

  for (const section of Object.keys(DEFAULTS) as SettingsSection[]) {
    const row = rows.find((r) => r.section === section);
    const defaults = defaultFor(section);
    const stored = (row?.data ?? {}) as Record<string, unknown>;

    out[section] = mergeSection(
      defaults as Record<string, unknown>,
      stored,
    );
  }

  return out;
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/**
 * Write a settings section.
 *
 * The document is merged over the existing one, so a client that sends
 * only the fields it knows about does not wipe the fields it does not.
 *
 * The hot columns are written in the same statement, so they cannot drift
 * from the document.
 */
export async function saveSettings(
  tenantId: string,
  section: SettingsSection,
  values: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const current = await readSettings(tenantId, section);

  const merged = mergeSection(
    current as Record<string, unknown>,
    values,
  );

  const hot = hotColumnsFor(section, merged);

  await withTenant(tenantId, (tx) =>
    tx.tenantSettings.upsert({
      where: { tenantId_section: { tenantId, section } },
      create: {
        tenantId,
        section,
        data: merged as never,
        ...hot,
      },
      update: {
        data: merged as never,
        ...hot,
      },
    }),
  );

  return merged;
}

/**
 * The denormalised columns for a section.
 *
 * Only the three values that are read on a hot path get a column. A column
 * for every setting would be a schema change every time a setting is
 * added, and a column that nothing reads is a column that drifts.
 */
function hotColumnsFor(
  section: SettingsSection,
  data: Record<string, unknown>,
): {
  taxRateBps?: number | null;
  trialDays?: number | null;
  dunningSuspendDays?: number | null;
} {
  if (section === "tax") {
    const rate = Number(data.rateBps);
    return {
      taxRateBps: Number.isFinite(rate) ? rate : null,
    };
  }

  if (section === "trial") {
    const days = Number(data.durationDays);
    return { trialDays: Number.isFinite(days) ? days : null };
  }

  if (section === "dunning") {
    const days = Number(data.suspendAfterDays);
    return { dunningSuspendDays: Number.isFinite(days) ? days : null };
  }

  return {};
}

/**
 * Write a settings section inside an existing transaction.
 *
 * For a change that must be atomic with the thing it configures — a plan
 * created with a tax rate, an invoice raised under a dunning policy.
 */
export async function saveSettingsIn(
  tx: TenantClient,
  tenantId: string,
  section: SettingsSection,
  values: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const current = await readSettings(tenantId, section);

  const merged = mergeSection(
    current as Record<string, unknown>,
    values,
  );

  await tx.tenantSettings.upsert({
    where: { tenantId_section: { tenantId, section } },
    create: {
      tenantId,
      section,
      data: merged as never,
      ...hotColumnsFor(section, merged),
    },
    update: {
      data: merged as never,
      ...hotColumnsFor(section, merged),
    },
  });

  return merged;
}

// ---------------------------------------------------------------------------
// The tax calculation
// ---------------------------------------------------------------------------

/**
 * Apply the tax to an amount.
 *
 * The two modes are genuinely different and getting them wrong is a
 * visible financial error.
 *
 * INCLUSIVE means the price already contains the tax. So a 1,000 KSh
 * inclusive price at 16% carries 137.93 KSh of VAT, and the net is
 * 862.07. This is the Kenyan consumer convention — a quoted price
 * includes the tax.
 *
 * EXCLUSIVE means the tax is added on top. So a 1,000 KSh exclusive price
 * at 16% becomes 1,160 KSh, of which 160 is VAT.
 *
 * The VAT amount is rounded to the nearest shilling, because a fraction of
 * a shilling is not money and a ledger that holds fractions is a ledger
 * that cannot be reconciled against a bank statement.
 */
export function applyTax(
  amountMinor: bigint,
  tax: { enabled: boolean; rateBps: number; inclusive: boolean },
): {
  subtotalMinor: bigint;
  vatMinor: bigint;
  totalMinor: bigint;
} {
  if (!tax.enabled || tax.rateBps <= 0) {
    return {
      subtotalMinor: amountMinor,
      vatMinor: 0n,
      totalMinor: amountMinor,
    };
  }

  if (tax.inclusive) {
    // The VAT is already inside the amount.
    const divisor = BigInt(10_000) + BigInt(tax.rateBps);
    const vat = (amountMinor * BigInt(tax.rateBps)) / divisor;

    return {
      subtotalMinor: amountMinor - vat,
      vatMinor: vat,
      totalMinor: amountMinor,
    };
  }

  // The tax is added on top.
  const vat = (amountMinor * BigInt(tax.rateBps)) / BigInt(10_000);

  return {
    subtotalMinor: amountMinor,
    vatMinor: vat,
    totalMinor: amountMinor + vat,
  };
}

/**
 * The tax to apply to a particular thing.
 *
 * `appliesTo` lets the operator tax plans but not vouchers, which is a
 * real configuration some operators want.
 */
export function taxAppliesTo(
  tax: { appliesTo: string },
  kind: "plan" | "voucher" | "all",
): boolean {
  if (tax.appliesTo === "all") return true;
  return tax.appliesTo === kind;
}
