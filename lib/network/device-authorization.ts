import { createHash, randomBytes } from "node:crypto";

export function createSiteRuntimeDeviceCode(): string {
  return randomBytes(8).toString("hex").toUpperCase();
}

export function normalizeSiteRuntimeDeviceCode(value: string): string | null {
  const normalized = value.replace(/-/g, "").trim().toUpperCase();
  return /^[A-F0-9]{16}$/.test(normalized) ? normalized : null;
}

export function hashSiteRuntimeDeviceCode(value: string): string {
  const normalized = normalizeSiteRuntimeDeviceCode(value);
  if (!normalized) throw new Error("invalid_site_runtime_device_code");
  return createHash("sha256").update(normalized).digest("hex");
}
