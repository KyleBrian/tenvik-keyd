import { NextResponse } from "next/server";
import { validationResponse } from "@/lib/payments/daraja";
import { readShortCode, resolveC2bCustomer } from "@/lib/payments/c2b";

export const dynamic = "force-dynamic";

/**
 * C2B validation callback.
 *
 * Only called when External Validation is enabled on the short code. Safaricom
 * waits roughly 8 seconds, so this must answer fast and must not do any
 * heavy work.
 *
 * The customer is resolved by account reference, phone and paybill — see
 * src/lib/payments/c2b.ts for why a bare account reference is not enough.
 * A reference that matches no customer, or matches more than one, is
 * rejected, because accepting an ambiguous payment is how one operator's
 * money ends up on another operator's ledger.
 */
export async function POST(req: Request) {
  const body = (await req.json()) as {
    TransID?: string;
    TransAmount?: string;
    BillRefNumber?: string;
    MSISDN?: string;
    BusinessShortCode?: string;
    OrgAccountCode?: string;
  };

  const reference = body.BillRefNumber?.trim();

  if (!reference) {
    return NextResponse.json(validationResponse(false));
  }

  try {
    const customer = await resolveC2bCustomer({
      reference,
      msisdn: body.MSISDN ?? null,
      shortCode: readShortCode(body),
    });

    // Unknown references are rejected so a customer cannot pay a bill that
    // does not exist. Valid references are accepted regardless of the amount,
    // because the amount is checked at confirmation.
    return NextResponse.json(validationResponse(Boolean(customer)));
  } catch {
    // If the database is unreachable, accept rather than bounce a customer
    // who has already committed money. Reconciliation catches it later.
    return NextResponse.json(validationResponse(true));
  }
}
