import { describe, it, expect } from "vitest";
import {
  buildCandidateUrl,
  buildCertifiedQrPayload,
  buildEtimsQrData,
  buildEtimsQrPayload,
  ETIMS_QR_FORMAT_VERSION,
  isQrFormatConfirmed,
} from "./qr";

const BASE = {
  tin: "P051234567A",
  bhfId: "00",
  rcptSign: "K9F2QW7ZC1XB4T8H",
  environment: "sandbox" as const,
};

describe("the QR data", () => {
  it("is the seller, the branch and the fiscal signature", () => {
    expect(buildEtimsQrData(BASE)).toBe("P051234567A00K9F2QW7ZC1XB4T8H");
  });

  it("refuses without a signature", () => {
    expect(() => buildEtimsQrData({ ...BASE, rcptSign: "" })).toThrow(
      /signature is required/,
    );
  });

  it("refuses without a seller PIN", () => {
    expect(() => buildEtimsQrData({ ...BASE, tin: "" })).toThrow(
      /seller PIN is required/,
    );
  });
});

describe("the candidate URL", () => {
  it("points at KRA's receipt page", () => {
    const url = buildCandidateUrl(BASE);
    expect(url).toContain("etims-sbx.kra.go.ke");
    expect(url).toContain("/common/link/etims/receipt/indexEtimsReceiptData");
    expect(url).toContain("Data=");
  });

  it("uses the production host in production", () => {
    const url = buildCandidateUrl({ ...BASE, environment: "production" });
    expect(url).toContain("https://etims.kra.go.ke/");
  });

  it("encodes the data", () => {
    const url = buildCandidateUrl(BASE);
    const data = new URL(url).searchParams.get("Data");
    expect(data).toBe("P051234567A00K9F2QW7ZC1XB4T8H");
  });
});

describe("an unconfirmed payload", () => {
  it("says so", () => {
    const payload = buildEtimsQrPayload(BASE);
    expect(payload.status).toBe("unconfirmed");
    expect(payload.reason).toMatch(/not been confirmed/);
  });

  it("does not hand out a usable url", () => {
    expect(buildEtimsQrPayload(BASE).url).toBeNull();
  });

  it("still carries the candidate, so it can be printed on a test invoice", () => {
    expect(buildEtimsQrPayload(BASE).candidateUrl).toContain("etims-sbx");
  });

  it("carries the format version", () => {
    expect(buildEtimsQrPayload(BASE).version).toBe(ETIMS_QR_FORMAT_VERSION);
  });
});

describe("a confirmed payload", () => {
  it("hands out the url", () => {
    const payload = buildEtimsQrPayload({ ...BASE, confirmed: true });
    expect(payload.status).toBe("confirmed");
    expect(payload.url).toContain("indexEtimsReceiptData");
    expect(payload.reason).toBeNull();
  });
});

describe("the certified builder", () => {
  it("refuses while the format is unconfirmed", () => {
    expect(() => buildCertifiedQrPayload(BASE)).toThrow(
      /refusing to produce a certified payload/,
    );
  });

  it("returns the payload once the format is confirmed", () => {
    const payload = buildCertifiedQrPayload({ ...BASE, confirmed: true });
    expect(payload.status).toBe("confirmed");
    expect(payload.url).not.toBeNull();
  });
});

describe("the confirmation switch", () => {
  it("is off unless the environment says otherwise", () => {
    expect(isQrFormatConfirmed({})).toBe(false);
    expect(isQrFormatConfirmed({ ETIMS_QR_FORMAT_CONFIRMED: "false" })).toBe(false);
    expect(isQrFormatConfirmed({ ETIMS_QR_FORMAT_CONFIRMED: "1" })).toBe(false);
  });

  it("is on when the environment says so", () => {
    expect(isQrFormatConfirmed({ ETIMS_QR_FORMAT_CONFIRMED: "true" })).toBe(true);
  });
});
