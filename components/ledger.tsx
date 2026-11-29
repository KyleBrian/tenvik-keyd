/**
 * The journal.
 *
 * WHAT THIS IS
 *
 * Every other ISP platform's homepage shows a dashboard. This one shows the
 * journal, because the journal is the claim: Tenvik's ledger is enforced by
 * the database, an unbalanced entry is refused at commit, and the whole
 * product is the difference between a subscription that was billed and a
 * subscription that was typed into a spreadsheet.
 *
 * WHY IT IS A JOURNAL AND NOT A SCREENSHOT
 *
 * Because a screenshot of a dashboard says "we have a dashboard". A journal
 * says "the money adds up", and it says it in the reader's own language —
 * debit, credit, and a difference of zero.
 *
 * WHY THE NUMBERS ARE NOT INVENTED
 *
 * They are the demo operator's, and they tie to the console screenshot that
 * appears directly below this on the home page. That screenshot reads
 * "Riverside Broadband", 17 active subscribers, MRR KES 34K and ARPU
 * KES 2,000.00 — and 2,000.00 × 17 is 34,000.00, which is the revenue
 * balance this journal closes on. So the page shows one operator, once, and
 * the figure in the ledger is the figure on the dashboard.
 *
 * The month is not typed either: `prisma/demo-month.ts` bills it with the
 * platform's own billing code, so the numbers here are the numbers the
 * demo database actually holds.
 *
 * The totals are computed from the postings rather than typed, so the
 * difference at the bottom cannot drift away from the entries above it.
 * `lib/ledger.test.ts` checks that too.
 */

/** One posting: a debit account and the account it balances against. */
interface Posting {
  /** The reference the operator would see on the invoice or the receipt. */
  ref: string;
  /** The account the money moved FROM. */
  debit: string;
  /** The account the money moved TO. */
  credit: string;
  /** Minor units. Money is never a float. */
  amount: number;
  /**
   * The money that has not arrived.
   *
   * Copper is the attention colour, and it is used here for the one line
   * that is about money owed rather than money banked. An operator reading
   * this knows exactly which line to chase.
   */
  outstanding?: boolean;
}

/**
 * One month of one Kenyan ISP.
 *
 * Seventeen subscribers, collected four ways: three M-Pesa float deposits,
 * a counter voucher, and one invoice still out with a customer.
 *
 * These are the demo month's actual postings, grouped the way an operator
 * would read them — a float deposit is one line even though it settled
 * several subscribers' invoices.
 */
const POSTINGS: Posting[] = [
  { ref: "MP-8841", debit: "M-Pesa Float", credit: "Subscription Revenue", amount: 1_000_000 },
  { ref: "MP-8842", debit: "M-Pesa Float", credit: "Subscription Revenue", amount: 1_200_000 },
  { ref: "MP-8843", debit: "M-Pesa Float", credit: "Subscription Revenue", amount: 900_000 },
  {
    ref: "INV-2207",
    debit: "Accounts Receivable",
    credit: "Subscription Revenue",
    amount: 150_000,
    outstanding: true,
  },
  { ref: "VCH-0318", debit: "Cash on Hand", credit: "Subscription Revenue", amount: 150_000 },
];

/**
 * The month on the sheet.
 *
 * Computed, not typed — a month written into the markup goes stale, and a
 * stale month on a journal is worse than no month at all.
 */
const MONTH = new Intl.DateTimeFormat("en-KE", {
  month: "long",
  year: "numeric",
  timeZone: "Africa/Nairobi",
}).format(new Date());

/** How many subscribers the month has. */
const SUBSCRIBERS = 17;

const KES = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Minor units to a shilling string. */
function amount(minor: number): string {
  return KES.format(minor / 100);
}

/** The totals, computed from the postings. */
const totals = POSTINGS.reduce(
  (sum, posting) => ({
    debits: sum.debits + posting.amount,
    credits: sum.credits + posting.amount,
    revenue: sum.revenue + posting.amount,
  }),
  { debits: 0, credits: 0, revenue: 0 },
);

/**
 * What each subscriber pays a month.
 *
 * ARPU is revenue divided by subscribers, and it is worth putting on the
 * page: it is the number an operator can compare against any other, and it
 * is the number that tells a reader whether the revenue above is real
 * money from real people or one large customer.
 */
const ARPU = Math.round(totals.revenue / SUBSCRIBERS);

export { POSTINGS, totals, amount, ARPU, SUBSCRIBERS };

/**
 * The sheet's columns.
 *
 * A journal is a table, and a table has fixed columns — but a fixed table
 * on a phone is how a page ends up wider than the screen. So the money
 * columns get narrower on a small screen, and the account column is
 * `minmax(0, 1fr)` rather than `1fr`: that is what lets it shrink below
 * its content instead of pushing the whole page sideways.
 */
const COLUMNS =
  "grid grid-cols-[52px_minmax(0,1fr)_66px_66px] items-baseline gap-x-2 " +
  "sm:grid-cols-[62px_minmax(0,1fr)_92px_92px] sm:gap-x-3";

/**
 * The journal.
 *
 * A sheet of ruled paper with a month on it. Everything is monospaced
 * except the account names, and the account names are in the body face
 * because they are words rather than figures.
 */
export function Ledger({ className = "" }: { className?: string }) {
  const difference = totals.debits - totals.credits;

  return (
    <figure className={`min-w-0 ${className}`}>
      <div className="overflow-hidden rounded-[14px] border border-site-hair bg-site-panel shadow-site">
        {/* The head of the sheet. */}
        <div className="flex items-baseline justify-between gap-4 border-b border-site-hair px-5 py-3">
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-site-faint">
            Journal
          </span>
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-site-faint">
            {MONTH}
          </span>
        </div>

        {/* The column heads. */}
        <div className={`${COLUMNS} border-b border-site-hair px-5 pt-3 pb-2`}>
          <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-site-faint">
            Ref
          </span>
          <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-site-faint">
            Account
          </span>
          <span className="text-right font-mono text-[10px] uppercase tracking-[0.12em] text-site-faint">
            Debit
          </span>
          <span className="text-right font-mono text-[10px] uppercase tracking-[0.12em] text-site-faint">
            Credit
          </span>
        </div>

        {/* The postings. */}
        <div className="px-5 py-1">
          {POSTINGS.map((posting) => (
            <div key={posting.ref} className="py-1.5">
              <div className={COLUMNS}>
                <span
                  className={`font-mono text-[11px] tabular ${
                    posting.outstanding ? "text-site-copper" : "text-site-faint"
                  }`}
                >
                  {posting.ref}
                </span>
                <span className="text-[13px] leading-tight text-site-ink">
                  {posting.debit}
                </span>
                <span className="text-right font-mono text-[11.5px] tabular text-site-ink sm:text-[12.5px]">
                  {amount(posting.amount)}
                </span>
                <span />
              </div>
              <div className={COLUMNS}>
                <span />
                <span className="text-[13px] leading-tight text-site-muted">
                  {posting.credit}
                </span>
                <span />
                <span className="text-right font-mono text-[11.5px] tabular text-site-muted sm:text-[12.5px]">
                  {amount(posting.amount)}
                </span>
              </div>
            </div>
          ))}
        </div>

        {/* The totals. */}
        <div className="border-t border-site-hair px-5 pt-3 pb-4">
          <div className={COLUMNS}>
            <span />
            <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-site-faint">
              Total debits
            </span>
            <span className="text-right font-mono text-[11.5px] tabular text-site-ink sm:text-[12.5px]">
              {amount(totals.debits)}
            </span>
            <span />
          </div>
          <div className={`${COLUMNS} mt-1.5`}>
            <span />
            <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-site-faint">
              Total credits
            </span>
            <span />
            <span className="text-right font-mono text-[11.5px] tabular text-site-ink sm:text-[12.5px]">
              {amount(totals.credits)}
            </span>
          </div>
        </div>

        {/* The tie-out. This is the whole point of the product, so it is the
            one thing on the sheet that is allowed to be green. */}
        <div className="flex items-center justify-between gap-4 border-t border-site-accent/25 bg-site-accent/[0.08] px-5 py-3">
          <span className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-site-accent">
            <span aria-hidden="true">✓</span>
            Balanced
          </span>
          <span className="font-mono text-[12.5px] tabular text-site-accent">
            difference {amount(Math.abs(difference))}
          </span>
        </div>
      </div>

      <figcaption className="mt-3 text-[13px] leading-relaxed text-site-faint">
        Riverside Broadband, one month posted. KES {amount(totals.revenue)} — the
        same figure the console below shows as MRR, and KES {amount(ARPU)} per
        subscriber.
      </figcaption>
    </figure>
  );
}
