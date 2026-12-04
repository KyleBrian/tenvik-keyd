/**
 * Normalise a station MAC address to the canonical uppercase colon form.
 * Accept colon, hyphen, Cisco dotted, or compact notation.
 */
export function normaliseMacAddress(value: string): string | null {
  const input = value.trim();
  const valid =
    /^(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(input) ||
    /^[0-9a-f]{12}$/i.test(input) ||
    /^[0-9a-f]{4}(?:\.[0-9a-f]{4}){2}$/i.test(input);
  if (!valid) return null;

  const compact = input.replace(/[:-]|\./g, "").toUpperCase();
  if (compact === "000000000000" || compact === "FFFFFFFFFFFF") return null;
  const firstOctet = Number.parseInt(compact.slice(0, 2), 16);
  if ((firstOctet & 1) === 1) return null;
  return compact.match(/.{2}/g)!.join(":");
}

/**
 * Return RouterOS HotSpot active-session or cookie IDs belonging to exactly
 * one username and station MAC. A MAC alone is not sufficient: the same
 * station may have an unrelated session under a different account.
 */
export function hotspotEntryIdsForDevice(
  rows: Array<Record<string, unknown>>,
  username: string,
  macAddress: string,
): string[] {
  const wantedMac = normaliseMacAddress(macAddress);
  if (!wantedMac) return [];

  return rows
    .filter((row) => {
      const rowUsername = String(row["user"] ?? row["name"] ?? "");
      const rowMac = normaliseMacAddress(String(row["mac-address"] ?? ""));
      return rowUsername === username && rowMac === wantedMac;
    })
    .map((row) => String(row[".id"] ?? ""))
    .filter(Boolean);
}
