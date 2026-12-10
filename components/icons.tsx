/**
 * The console's icons.
 *
 * A small hand-drawn set instead of an icon package: seven glyphs on a
 * 24-unit grid, stroke only, currentColor. That means an icon takes the
 * colour of the text beside it, so a hover on the link tints the glyph and
 * the label together instead of only one of them.
 */

type IconProps = {
  className?: string;
};

const BASE = "h-5 w-5";

function Svg({
  className,
  children,
}: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`${BASE} ${className ?? ""}`}
    >
      {children}
    </svg>
  );
}

/** A bill: a page with a torn foot. */
export function InvoiceIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M6 3h12v16.5l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-2 1.5V3Z" />
      <path d="M9 7.5h6M9 11h6M9 14.5h3" />
    </Svg>
  );
}

/** Payment history: a clock and an arrow coming back. */
export function HistoryIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" />
      <path d="M3.5 4.5V10H9" />
      <path d="M12 8v4.5l3 1.8" />
    </Svg>
  );
}

/** Record a payment: money going into a tray. */
export function RecordPaymentIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 3v10" />
      <path d="M8 9.5 12 13.5l4-4" />
      <path d="M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15" />
    </Svg>
  );
}

/** M-Pesa request: a phone with a rising signal. */
export function PhoneRequestIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
      <path d="M10.5 18.5h3" />
      <path d="M18.5 6.5a7 7 0 0 1 0 7" />
      <path d="M21 4a10.5 10.5 0 0 1 0 12" />
    </Svg>
  );
}

/** A router: a box with uplink marks. */
export function RouterIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <rect x="3" y="13" width="18" height="7" rx="2" />
      <path d="M7 16.5h.01M10 16.5h.01" />
      <path d="M8 9.5a5.5 5.5 0 0 1 8 0" />
      <path d="M5.5 6.5a9.5 9.5 0 0 1 13 0" />
    </Svg>
  );
}

/** A scan: a target made of four corners. */
export function ScanIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9" />
      <path d="M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9" />
      <path d="M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15" />
      <path d="M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15" />
      <path d="M4 12h16" />
    </Svg>
  );
}

/** A plus, for "create the thing that is missing". */
export function PlusIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

/** A refresh arrow. Animate it with `animate-spin` while a refresh runs. */
export function RefreshIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M20 12a8 8 0 1 1-2.4-5.7" />
      <path d="M20 4.5V10h-5.5" />
    </Svg>
  );
}

/** A tick, in a circle. */
export function CheckCircleIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m8.5 12 2.5 2.5 4.5-5" />
    </Svg>
  );
}

/** A warning triangle. */
export function WarningIcon({ className }: IconProps) {
  return (
    <Svg className={className}>
      <path d="M12 4.5 21 19.5H3L12 4.5Z" />
      <path d="M12 10v4M12 17h.01" />
    </Svg>
  );
}
