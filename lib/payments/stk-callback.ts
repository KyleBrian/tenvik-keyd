import { toShillings } from "./daraja";

export interface StkIntentCandidate {
  id: string;
  amountMinor: bigint;
}

/**
 * Select a pending intent only when the callback amount leaves exactly one
 * candidate. The caller must already have narrowed candidates by canonical
 * phone, status, missing checkout id and a short creation-time window.
 */
export function selectUniqueStkIntentCandidate<T extends StkIntentCandidate>(
  candidates: T[],
  callbackAmountShillings: number,
): T | null {
  if (
    !Number.isSafeInteger(callbackAmountShillings) ||
    callbackAmountShillings <= 0
  ) {
    return null;
  }

  const matches = candidates.filter(
    (candidate) => toShillings(candidate.amountMinor) === callbackAmountShillings,
  );

  return matches.length === 1 ? matches[0]! : null;
}
