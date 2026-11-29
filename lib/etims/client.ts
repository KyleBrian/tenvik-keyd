/**
 * The KRA eTIMS OSCU client.
 *
 * OSCU is the Online Sales Control Unit: the taxpayer's own invoicing system
 * posts a sales document to KRA, KRA counters it, signs it and returns the
 * fiscal stamp. That signature is what makes the invoice a tax document.
 *
 * THE LIFECYCLE
 * -------------
 *   1. `initializeDevice` — a one-time handshake per branch and device. It
 *      exchanges the taxpayer PIN, the branch id and the device serial for a
 *      communication key (`cmcKey`). Every later call carries that key, so
 *      it is a credential and belongs in the environment, not in the
 *      database and not in the source.
 *
 *   2. `saveSale` — posts the packed document and receives the fiscal stamp:
 *      the receipt number, the internal data and the receipt signature.
 *
 *   3. `initiateEtimsInvoice` — the application-facing entry point. It loads
 *      the invoice, packs it, sends it and writes the result back onto the
 *      invoice row.
 *
 * WHAT THIS CLIENT REFUSES TO DO
 * -------------------------------
 *   - Send for a tenant that is not certified. KRA rejects those, and a
 *     rejection that looks like success is the worst outcome available.
 *
 *   - Write a QR payload that has not been confirmed against a primary KRA
 *     source. The fiscal stamp still goes on the invoice; the QR waits.
 *     See src/lib/etims/qr.ts for why.
 *
 * SOURCES
 * -------
 *   https://www.kra.go.ke/images/publications/OSCU_VSCU_Step-by-Step_Guide-on-how-to-sign-up.pdf
 *   https://github.com/MutaiT/etims
 *   https://github.com/ToshGitonga0/kra-etims
 */

import { withTenant } from "@/lib/db";
import {
  packInvoice,
  type EtimsBuyer,
  type EtimsEnvironment,
  type EtimsSalesRequest,
  type EtimsSourceLine,
} from "./packing";
import { buildEtimsQrPayload, isQrFormatConfirmed } from "./qr";

/** The endpoint that exchanges the PIN and device serial for a cmcKey. */
export const ETIMS_INIT_PATH = "/selectInitOsdcInfo";

/** The endpoint that submits a sales document or a credit note. */
export const ETIMS_SALES_PATH = "/saveTrnsSalesOsdc";

/** The base URLs KRA publishes for the two environments. */
export const ETIMS_BASE_URLS: Record<EtimsEnvironment, string> = {
  sandbox: "https://etims-api-sbx.kra.go.ke",
  production: "https://etims-api.kra.go.ke",
};

/**
 * Read the environment the eTIMS client talks to.
 *
 * Unset or blank means the sandbox, and that default is deliberate: an
 * invoice filed against the wrong tax authority is a financial event
 * that cannot be undone, so the default has to be the direction that
 * files nothing real. An operator turns it over deliberately.
 *
 * Anything that is neither "sandbox" nor "production" is an error, not
 * a value to pass through. The receipt URL is built by looking the
 * environment up in a map of hosts, and an unknown key in that map
 * produces `https://undefined/...` — a broken link that still looks
 * like a KRA link. Saying so here is cheaper than discovering it from
 * a customer's failed receipt.
 */
export function parseEtimsEnvironment(
  raw: string | undefined | null,
): EtimsEnvironment {
  const value = (raw ?? "").trim().toLowerCase();

  if (value === "") return "sandbox";
  if (value === "sandbox" || value === "production") return value;

  throw new Error(
    `ETIMS_ENVIRONMENT ("${raw}") is not a value this platform knows. ` +
      'It must be "sandbox" or "production". Nothing was sent to KRA.',
  );
}

/**
 * The response envelope every OSCU endpoint returns.
 *
 * `resultCd` is a STRING. "000" is success; anything else is a failure with
 * a message. Reading it as a number would turn "000" into 0 and then compare
 * it to 0 correctly by accident, but "001" would become 1 and so would "01",
 * and the codes are not interchangeable.
 */
export interface EtimsEnvelope {
  resultCd: string;
  resultMsg?: string;
  resultDt?: string;
  data?: unknown;
}

/** The fiscal stamp KRA returns for a saved sale. */
export interface EtimsReceipt {
  /** The receipt number for this receipt type. */
  curRcptNo: number;
  /** The total receipts issued by this branch. */
  totRcptNo: number;
  /** The internal data printed on the receipt. */
  intrlData: string;
  /** The fiscal signature. */
  rcptSign: string;
  /** The date and time KRA stamped it with. */
  sdcDateTime: string;
}

/**
 * The HTTP seam.
 *
 * The client talks to KRA through this, so a test can drive every path —
 * success, a KRA rejection, a timeout — without a network.
 */
export interface EtimsTransport {
  post(
    url: string,
    body: unknown,
    init: { headers: Record<string, string>; signal?: AbortSignal },
  ): Promise<{ ok: boolean; status: number; json: unknown }>;
}

/** A transport that uses the global fetch. */
export const fetchEtimsTransport: EtimsTransport = {
  async post(url, body, init) {
    const response = await fetch(url, {
      method: "POST",
      headers: init.headers,
      body: JSON.stringify(body),
      ...(init.signal ? { signal: init.signal } : {}),
    });

    let json: unknown = null;
    try {
      json = await response.json();
    } catch {
      json = null;
    }

    return { ok: response.ok, status: response.status, json };
  },
};

export interface EtimsClientOptions {
  environment: EtimsEnvironment;
  /** The taxpayer PIN. */
  tin: string;
  /** The branch id. "00" is the head office for most taxpayers. */
  bhfId: string;
  /** The device serial KRA approved for this branch. */
  deviceSerial: string;
  /** The communication key. A credential — never logged, never stored here. */
  cmcKey?: string;
  transport?: EtimsTransport;
  timeoutMs?: number;
  /** Overrides the base URL. Only for a proxy or a test double. */
  baseUrl?: string;
}

/** A KRA error, carrying the code KRA returned. */
export class EtimsError extends Error {
  readonly resultCd: string;
  readonly path: string;

  constructor(message: string, resultCd: string, path: string) {
    super(message);
    this.name = "EtimsError";
    this.resultCd = resultCd;
    this.path = path;
  }
}

/** The device details KRA returns from the initialisation handshake. */
export interface EtimsDeviceInfo {
  cmcKey: string;
  taxpayerName?: string;
  branchName?: string;
  sdcId?: string;
  mrcNo?: string;
}

export class EtimsClient {
  private readonly options: EtimsClientOptions;
  private readonly transport: EtimsTransport;
  private readonly timeoutMs: number;

  constructor(options: EtimsClientOptions) {
    this.options = options;
    this.transport = options.transport ?? fetchEtimsTransport;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  private baseUrl(): string {
    if (this.options.baseUrl) return this.options.baseUrl.replace(/\/$/, "");
    return ETIMS_BASE_URLS[this.options.environment];
  }

  /**
   * Send a request and unwrap the envelope.
   *
   * A KRA-level failure (resultCd other than "000") and an HTTP-level failure
   * are different problems and are reported differently, so they are not
   * collapsed into one error here.
   */
  private async request(path: string, body: unknown): Promise<EtimsEnvelope> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: { ok: boolean; status: number; json: unknown };
    try {
      response = await this.transport.post(`${this.baseUrl()}${path}`, body, {
        headers: {
          "Content-Type": "application/json",
          // KRA's samples omit the credentials from the body but the tables
          // list them as fields, and the error "There is no Header
          // information" (code 900) comes back when they are missing
          // entirely. They are sent both ways.
          tin: this.options.tin,
          bhfId: this.options.bhfId,
          ...(this.options.cmcKey ? { cmcKey: this.options.cmcKey } : {}),
        },
        signal: controller.signal,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : String(error);
      if (message.includes("abort")) {
        throw new EtimsError(
          `KRA did not answer ${path} within ${this.timeoutMs}ms.`,
          "TIMEOUT",
          path,
        );
      }
      throw new EtimsError(
        `Could not reach KRA at ${this.baseUrl()}${path}: ${message}`,
        "TRANSPORT",
        path,
      );
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      throw new EtimsError(
        `KRA returned HTTP ${response.status} for ${path}.`,
        `HTTP_${response.status}`,
        path,
      );
    }

    const envelope = response.json as EtimsEnvelope | null;
    if (!envelope || typeof envelope.resultCd !== "string") {
      throw new EtimsError(
        `KRA returned an unreadable response for ${path}.`,
        "MALFORMED",
        path,
      );
    }

    if (envelope.resultCd !== "000") {
      throw new EtimsError(
        `KRA rejected ${path}: ${envelope.resultCd} ${envelope.resultMsg ?? ""}`.trim(),
        envelope.resultCd,
        path,
      );
    }

    return envelope;
  }

  /**
   * Exchange the PIN, branch and device serial for a communication key.
   *
   * This is the only call that does not need a cmcKey — its whole purpose is
   * to produce one.
   */
  async initializeDevice(): Promise<EtimsDeviceInfo> {
    const envelope = await this.request(ETIMS_INIT_PATH, {
      tin: this.options.tin,
      bhfId: this.options.bhfId,
      dvcSrlNo: this.options.deviceSerial,
    });

    const data = (envelope.data ?? {}) as {
      info?: Record<string, unknown>;
      cmcKey?: string;
    };
    const info = data.info ?? (data as Record<string, unknown>);
    const cmcKey =
      (info.cmcKey as string | undefined) ?? (data.cmcKey as string | undefined);

    if (!cmcKey) {
      throw new EtimsError(
        "KRA accepted the initialisation but returned no communication key.",
        "NO_CMC_KEY",
        ETIMS_INIT_PATH,
      );
    }

    return {
      cmcKey,
      taxpayerName: info.tradeNm as string | undefined,
      branchName: info.bhfNm as string | undefined,
      // KRA's sample spells this sdcId and its table spells it sdicId. Both
      // are read because the documentation disagrees with itself here.
      sdcId: (info.sdcId as string | undefined) ?? (info.sdicId as string | undefined),
      mrcNo: info.mrcNo as string | undefined,
    };
  }

  /**
   * Submit a sales document and return the fiscal stamp.
   */
  async saveSale(body: EtimsSalesRequest): Promise<EtimsReceipt> {
    const envelope = await this.request(ETIMS_SALES_PATH, body);
    const data = (envelope.data ?? {}) as Record<string, unknown>;

    const rcptSign = data.rcptSign as string | undefined;
    if (!rcptSign) {
      throw new EtimsError(
        "KRA accepted the document but returned no receipt signature. The " +
          "invoice cannot be treated as fiscalised.",
        "NO_SIGNATURE",
        ETIMS_SALES_PATH,
      );
    }

    return {
      curRcptNo: Number(data.curRcptNo ?? 0),
      totRcptNo: Number(data.totRcptNo ?? 0),
      intrlData: String(data.intrlData ?? ""),
      rcptSign,
      sdcDateTime: String(data.sdcDateTime ?? ""),
    };
  }
}

// ---------------------------------------------------------------------------
// The application-facing entry point
// ---------------------------------------------------------------------------

export interface EtimsConfig {
  environment: EtimsEnvironment;
  /** The taxpayer PIN of the seller. */
  sellerTin: string;
  sellerName: string;
  sellerInitials: string;
  sellerAddress: string;
  sellerPhone: string;
  sellerEmail: string;
  deviceSerial: string;
  /** The branch id. */
  bhfId: string;
  /** The communication key, from the environment. */
  cmcKey: string;
}

export interface InitiateInvoiceResult {
  invoiceId: string;
  /** The KRA receipt reference written to the invoice. */
  controlNumber: string;
  /** Whether a QR payload was written. */
  qrWritten: boolean;
  /** Whether the QR payload is cleared for a fiscal invoice. */
  qrStatus: "confirmed" | "unconfirmed";
  receipt: EtimsReceipt;
}

export interface InitiateInvoiceOptions {
  tenantId: string;
  invoiceId: string;
  config: EtimsConfig;
  transport?: EtimsTransport;
  timeoutMs?: number;
  /** Overrides the clock, for a test. */
  now?: Date;
  /** The KRA sequential document number. Derived from the invoice when absent. */
  invcNo?: number;
}

/**
 * Read the tenant's eTIMS configuration out of the environment and the
 * database.
 *
 * The communication key is NOT in the database. There is no encrypted column
 * for it in the schema, and adding one is a schema change this phase does
 * not make, so it is read from the environment.
 */
export async function loadEtimsConfig(
  tenantId: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<EtimsConfig> {
  const cmcKey = env.ETIMS_CMC_KEY;
  if (!cmcKey) {
    throw new Error(
      "eTIMS: ETIMS_CMC_KEY is not set. The communication key is issued by " +
        "KRA during device initialisation and must be supplied from the " +
        "environment.",
    );
  }

  const row = await withTenant(tenantId, async (tx) => {
    const tenant = await tx.tenant.findUnique({
      where: { id: tenantId },
      select: {
        etimsMode: true,
        kraPin: true,
        etimsConfig: {
          select: {
            sellerTin: true,
            sellerName: true,
            sellerInitials: true,
            sellerAddress: true,
            sellerPhone: true,
            sellerEmail: true,
            deviceSerial: true,
            isActive: true,
          },
        },
      },
    });
    return tenant;
  });

  if (!row) throw new Error(`eTIMS: tenant ${tenantId} does not exist.`);
  if (!row.etimsConfig || !row.etimsConfig.isActive) {
    throw new Error(
      `eTIMS: tenant ${tenantId} has no active eTIMS configuration. An ` +
        "operator must set up the seller details before sending invoices.",
    );
  }

  // The environment, validated rather than cast.
  //
  // The default is the sandbox, and that default is deliberate: an
  // invoice that goes to the wrong tax authority is a financial event
  // nobody can undo, so the safe direction is the one that does not
  // file anything real. An operator turns it over deliberately.
  //
  // It used to be a cast — `as EtimsEnvironment | undefined` — which let
  // a typo through. `ETIMS_ENVIRONMENT=live` produced a receipt URL
  // pointing at `https://undefined/...`, which is a broken link with a
  // correct-looking shape. The value is checked now.
  const environment = parseEtimsEnvironment(env.ETIMS_ENVIRONMENT);

  return {
    environment,
    sellerTin: row.etimsConfig.sellerTin || row.kraPin || "",
    sellerName: row.etimsConfig.sellerName,
    sellerInitials: row.etimsConfig.sellerInitials,
    sellerAddress: row.etimsConfig.sellerAddress,
    sellerPhone: row.etimsConfig.sellerPhone,
    sellerEmail: row.etimsConfig.sellerEmail,
    deviceSerial: row.etimsConfig.deviceSerial ?? "",
    bhfId: env.ETIMS_BHF_ID ?? "00",
    cmcKey,
  };
}

/**
 * Refuse to send for a tenant that KRA has not certified.
 *
 * Split out from `initiateEtimsInvoice` so the rule can be tested without a
 * database. It is the single most important guard in this module: an
 * uncertified tenant's document will be rejected by KRA, and a rejection
 * that looks like a success is the worst outcome available.
 */
export function assertCertifiedTenant(
  etimsMode: string | null | undefined,
): void {
  if (etimsMode === "certified") return;

  throw new EtimsError(
    `eTIMS: this tenant is not certified for e-invoicing ` +
      `(etims_mode is "${etimsMode ?? "unset"}"). Certification is granted ` +
      "by KRA after a device is approved and the integration is tested " +
      "against the sandbox. The invoice was not sent.",
    "NOT_CERTIFIED",
    ETIMS_SALES_PATH,
  );
}

/**
 * The KRA sequential document number, taken from our invoice number.
 *
 * Our numbers are `INV-000123`, so the trailing digits are already a
 * per-tenant sequence and using them keeps the two systems in step.
 */
export function invoiceNumberToControlNumber(invoiceNumber: string): number {
  const match = /(\d+)\s*$/.exec(invoiceNumber);
  if (!match) return 1;
  const value = Number.parseInt(match[1], 10);
  return Number.isFinite(value) && value > 0 ? value : 1;
}

/**
 * Send an invoice to KRA and record the fiscal stamp on it.
 *
 * Refuses to send for a tenant that is not certified. That refusal is the
 * point: an uncertified tenant's document will be rejected by KRA, and the
 * platform must not report a rejection as a success.
 */
export async function initiateEtimsInvoice(
  options: InitiateInvoiceOptions,
): Promise<InitiateInvoiceResult> {
  const { tenantId, invoiceId, config } = options;
  const now = options.now ?? new Date();

  const loaded = await withTenant(tenantId, async (tx) => {
    const tenant = await tx.tenant.findUnique({
      where: { id: tenantId },
      select: { etimsMode: true },
    });
    const invoice = await tx.invoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true,
        number: true,
        subtotalMinor: true,
        vatMinor: true,
        totalMinor: true,
        issuedAt: true,
        lines: true,
        customer: {
          select: { fullName: true, kraPin: true, phone: true },
        },
      },
    });
    return { tenant, invoice };
  });

  if (!loaded.tenant) {
    throw new Error(`eTIMS: tenant ${tenantId} does not exist.`);
  }
  if (loaded.tenant.etimsMode !== "certified") {
    assertCertifiedTenant(loaded.tenant.etimsMode);
  }
  if (!loaded.invoice) {
    throw new Error(`eTIMS: invoice ${invoiceId} does not exist.`);
  }

  const invoice = loaded.invoice;
  const lines = (invoice.lines as unknown as EtimsSourceLine[] | null) ?? [];
  if (lines.length === 0) {
    throw new Error(
      `eTIMS: invoice ${invoice.number} has no lines, so there is nothing to send.`,
    );
  }

  const buyer: EtimsBuyer = {
    name: invoice.customer.fullName,
    tin: invoice.customer.kraPin ?? null,
    phone: invoice.customer.phone ?? null,
  };

  const body = packInvoice({
    invoice: {
      id: invoice.id,
      number: invoice.number,
      subtotalMinor: invoice.subtotalMinor.toString(),
      vatMinor: invoice.vatMinor.toString(),
      totalMinor: invoice.totalMinor.toString(),
      issuedAt: invoice.issuedAt,
    },
    lines,
    seller: {
      name: config.sellerName,
      tin: config.sellerTin,
      address: config.sellerAddress,
      phone: config.sellerPhone,
      email: config.sellerEmail,
      initials: config.sellerInitials,
    },
    buyer,
    invcNo: options.invcNo ?? invoiceNumberToControlNumber(invoice.number),
    bhfId: config.bhfId,
    cmcKey: config.cmcKey,
    confirmedAt: now,
  });

  const client = new EtimsClient({
    environment: config.environment,
    tin: config.sellerTin,
    bhfId: config.bhfId,
    deviceSerial: config.deviceSerial,
    cmcKey: config.cmcKey,
    ...(options.transport ? { transport: options.transport } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  });

  const receipt = await client.saveSale(body);

  const qr = buildEtimsQrPayload({
    tin: config.sellerTin,
    bhfId: config.bhfId,
    rcptSign: receipt.rcptSign,
    environment: config.environment,
    confirmed: isQrFormatConfirmed(process.env),
  });

  // The control number is the KRA receipt reference. The QR is only written
  // when its format has been confirmed against a primary source — an
  // unconfirmed URL on a fiscal invoice fails to resolve for a customer
  // trying to claim the VAT.
  const controlNumber = `${receipt.curRcptNo}/${receipt.totRcptNo}`;

  await withTenant(tenantId, async (tx) => {
    await tx.invoice.update({
      where: { id: invoiceId },
      data: {
        kraControlNumber: controlNumber,
        ...(qr.status === "confirmed" && qr.url ? { kraQrCode: qr.url } : {}),
      },
    });
  });

  return {
    invoiceId,
    controlNumber,
    qrWritten: qr.status === "confirmed",
    qrStatus: qr.status,
    receipt,
  };
}
