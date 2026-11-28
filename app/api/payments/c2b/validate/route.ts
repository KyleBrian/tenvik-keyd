import { NextResponse } from "next/server";
import { withTenant } from "@/lib/db";
import { validationResponse } from "@/lib/payments/daraja";
import { readShortCode, resolveC2bCustomer } from "@/lib/payments/c2b";
import { amountDue } from "@/lib/billing/amount-due";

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
 *
 * THE AMOUNT
 * ----------
 * The response carries the amount the account owes, so the customer is
 * charged their package price rather than whatever they typed on the
 * handset. It is the outstanding balance on their bills if they have any,
 * and the price of their package if they do not — see
 * `lib/billing/amount-due.ts`.
 *
 * When the amount cannot be determined the response carries no amount at
 * all, rather than a zero. A zero would tell Safaricom to collect nothing;
 * no amount lets the customer type it, which is the right failure.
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

    if (!customer) {
      // Unknown references are rejected so a customer cannot pay a bill
      // that does not exist.
      return NextResponse.json(validationResponse(false));
    }

    // What they owe, so the paybill collects the right figure.
    const due = await withTenant(customer.tenantId, (tx) =>
      amountDue(tx, customer.tenantId, customer.customerId),
    );

    return NextResponse.json(
      validationResponse(true, {
        amountMinor:
          due.reason === "staff" || due.reason === "nothing"
            ? null
            : due.amountMinor,
        accountReference: customer.accountNumber,
      }),
    );
  } catch {
    // If the database is unreachable, accept rather than bounce a customer
    // who has already committed money. Reconciliation catches it later.
    return NextResponse.json(validationResponse(true));
  }
}
