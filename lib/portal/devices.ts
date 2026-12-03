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
