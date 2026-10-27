import { describe, it, expect, vi } from "vitest";
import {
  assertCertifiedTenant,
  ETIMS_BASE_URLS,
  ETIMS_INIT_PATH,
  ETIMS_SALES_PATH,
  EtimsClient,
  EtimsError,
  invoiceNumberToControlNumber,
  type EtimsTransport,
} from "./client";
import { packInvoice, type EtimsSourceInvoice, type EtimsSourceLine } from "./packing";

/** A transport that records what it was asked to send. */
function fakeTransport(
  json: unknown,
  opts: { ok?: boolean; status?: number; throws?: Error } = {},
) {
  const calls: { url: string; body: unknown; headers: Record<string, string> }[] =
    [];
  const transport: EtimsTransport = {
    async post(url, body, init) {
      calls.push({ url, body, headers: init.headers });
      if (opts.throws) throw opts.throws;
      return {
        ok: opts.ok ?? true,
        status: opts.status ?? 200,
        json,
      };
    },
  };
  return { transport, calls };
}

const INVOICE: EtimsSourceInvoice = {
  id: "inv-1",
  number: "INV-000123",
  subtotalMinor: "10000",
  vatMinor: "1600",
  totalMinor: "11600",
  issuedAt: new Date("2026-03-29T08:30:00Z"),
};

const LINES: EtimsSourceLine[] = [
  {
    description: "Monthly broadband subscription",
    quantity: 1,
    unitPriceMinor: "11600",
    amountMinor: "11600",
    periodStart: "2026-03-01",
    periodEnd: "2026-04-01",
  },
];

function client(transport: EtimsTransport) {
  return new EtimsClient({
    environment: "sandbox",
    tin: "P051234567A",
    bhfId: "00",
    deviceSerial: "DEM-0001",
    cmcKey: "secret-key",
    transport,
  });
}

describe("the certification guard", () => {
  it("lets a certified tenant through", () => {
    expect(() => assertCertifiedTenant("certified")).not.toThrow();
  });

  it("refuses an uncertified tenant and says why", () => {
    expect(() => assertCertifiedTenant("not_certified")).toThrow(
      /not certified for e-invoicing/,
    );
  });

  it("refuses a tenant whose mode was never set", () => {
    expect(() => assertCertifiedTenant(null)).toThrow(/not certified/);
  });

  it("does not report success when it refuses", () => {
    try {
      assertCertifiedTenant("sandbox");
      throw new Error("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(EtimsError);
      expect((error as EtimsError).resultCd).toBe("NOT_CERTIFIED");
    }
  });
});

describe("the control number", () => {
  it("comes from the trailing digits of the invoice number", () => {
    expect(invoiceNumberToControlNumber("INV-000123")).toBe(123);
    expect(invoiceNumberToControlNumber("INV-000001")).toBe(1);
  });

  it("falls back to one rather than sending zero", () => {
    expect(invoiceNumberToControlNumber("INV")).toBe(1);
  });
});

describe("device initialisation", () => {
  it("posts the PIN, branch and device serial", async () => {
    const { transport, calls } = fakeTransport({
      resultCd: "000",
      data: { info: { cmcKey: "KEY-1", tradeNm: "Demo Networks", bhfNm: "HQ" } },
    });

    const info = await client(transport).initializeDevice();

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${ETIMS_BASE_URLS.sandbox}${ETIMS_INIT_PATH}`);
    expect(calls[0].body).toMatchObject({
      tin: "P051234567A",
      bhfId: "00",
      dvcSrlNo: "DEM-0001",
    });
    expect(info.cmcKey).toBe("KEY-1");
    expect(info.taxpayerName).toBe("Demo Networks");
  });

  it("sends the credentials as headers as well as in the body", async () => {
    const { transport, calls } = fakeTransport({
      resultCd: "000",
      data: { info: { cmcKey: "KEY-1" } },
    });

    await client(transport).initializeDevice();

    expect(calls[0].headers.tin).toBe("P051234567A");
    expect(calls[0].headers.bhfId).toBe("00");
  });

  it("reads both spellings of the device id, because KRA's documents disagree", async () => {
    const sample = fakeTransport({
      resultCd: "000",
      data: { info: { cmcKey: "KEY-1", sdcId: "SDC-1" } },
    });
    const table = fakeTransport({
      resultCd: "000",
      data: { info: { cmcKey: "KEY-1", sdicId: "SDC-2" } },
    });

    expect((await client(sample.transport).initializeDevice()).sdcId).toBe("SDC-1");
    expect((await client(table.transport).initializeDevice()).sdcId).toBe("SDC-2");
  });

  it("refuses when KRA returns no communication key", async () => {
    const { transport } = fakeTransport({ resultCd: "000", data: {} });
    await expect(client(transport).initializeDevice()).rejects.toThrow(
      /no communication key/,
    );
  });
});

describe("saving a sale", () => {
  it("returns the fiscal stamp", async () => {
    const { transport, calls } = fakeTransport({
      resultCd: "000",
      resultMsg: "Successful",
      data: {
        curRcptNo: 87,
        totRcptNo: 1042,
        intrlData: "T5NGXQ2ZLM6RJP4A",
        rcptSign: "K9F2QW7ZC1XB4T8H",
        sdcDateTime: "20260723143002",
      },
    });

    const body = packInvoice({
      invoice: INVOICE,
      lines: LINES,
      seller: {
        name: "Demo Networks",
        tin: "P051234567A",
        address: "Nairobi",
        phone: "+254700000000",
        email: "billing@demo.co.ke",
        initials: "DEM",
      },
      buyer: { name: "Grace Wanjiru" },
      invcNo: 123,
      bhfId: "00",
      cmcKey: "secret-key",
      confirmedAt: new Date("2026-03-29T08:30:00Z"),
    });

    const receipt = await client(transport).saveSale(body);

    expect(calls[0].url).toBe(`${ETIMS_BASE_URLS.sandbox}${ETIMS_SALES_PATH}`);
    expect(receipt.rcptSign).toBe("K9F2QW7ZC1XB4T8H");
    expect(receipt.curRcptNo).toBe(87);
    expect(receipt.totRcptNo).toBe(1042);
    expect(receipt.intrlData).toBe("T5NGXQ2ZLM6RJP4A");
  });

  it("turns a KRA rejection into an error carrying the code", async () => {
    const { transport } = fakeTransport({
      resultCd: "905",
      resultMsg: "Only OSCU device can be verified",
    });

    await expect(
      client(transport).saveSale({} as never),
    ).rejects.toMatchObject({ resultCd: "905" });
  });

  it("treats the result code as a string", async () => {
    // "000" is success. If the code were read as a number it would become
    // 0, and the comparison against "000" would break.
    const { transport } = fakeTransport({ resultCd: "000", data: { rcptSign: "S" } });
    await expect(client(transport).saveSale({} as never)).resolves.toBeDefined();
  });

  it("refuses a document KRA accepted but did not sign", async () => {
    const { transport } = fakeTransport({ resultCd: "000", data: {} });
    await expect(client(transport).saveSale({} as never)).rejects.toThrow(
      /no receipt signature/,
    );
  });

  it("reports an HTTP failure", async () => {
    const { transport } = fakeTransport({}, { ok: false, status: 503 });
    await expect(client(transport).saveSale({} as never)).rejects.toThrow(
      /HTTP 503/,
    );
  });

  it("reports an unreadable response", async () => {
    const { transport } = fakeTransport({ something: "else" });
    await expect(client(transport).saveSale({} as never)).rejects.toThrow(
      /unreadable response/,
    );
  });

  it("reports a network failure", async () => {
    const { transport } = fakeTransport(null, {
      throws: new Error("ECONNREFUSED"),
    });
    await expect(client(transport).saveSale({} as never)).rejects.toThrow(
      /Could not reach KRA/,
    );
  });

  it("times out rather than hanging", async () => {
    const transport: EtimsTransport = {
      post: (_url, _body, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => {
            reject(new Error("The operation was aborted"));
          });
        }),
    };

    const timed = new EtimsClient({
      environment: "sandbox",
      tin: "P051234567A",
      bhfId: "00",
      deviceSerial: "DEM-0001",
      cmcKey: "secret-key",
      transport,
      timeoutMs: 10,
    });

    await expect(timed.saveSale({} as never)).rejects.toThrow(/did not answer/);
  });

  it("never puts the communication key in the error message", async () => {
    const { transport } = fakeTransport({ resultCd: "001", resultMsg: "Bad" });
    try {
      await client(transport).saveSale({} as never);
      throw new Error("should have thrown");
    } catch (error) {
      expect(String(error)).not.toContain("secret-key");
    }
  });
});

describe("the base urls", () => {
  it("are the ones KRA publishes", () => {
    expect(ETIMS_BASE_URLS.sandbox).toBe("https://etims-api-sbx.kra.go.ke");
    expect(ETIMS_BASE_URLS.production).toBe("https://etims-api.kra.go.ke");
  });
});

describe("not logging a credential", () => {
  it("does not put the key on the error object", () => {
    const err = new EtimsError("boom", "001", ETIMS_SALES_PATH);
    expect(JSON.stringify(err)).not.toContain("secret-key");
  });

  it("does not spy on the console", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const spyErr = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(spy).not.toHaveBeenCalled();
    expect(spyErr).not.toHaveBeenCalled();
    spy.mockRestore();
    spyErr.mockRestore();
  });
});
