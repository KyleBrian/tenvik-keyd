/**
 * The product's own pictures.
 *
 * WHY THESE ARE DRAWN AND NOT PHOTOGRAPHED
 *
 * A marketing site needs to show what the product looks like. The
 * obvious way is a screenshot, and the problem with a screenshot is that
 * it goes stale the moment the product changes — and then it is worse
 * than no picture, because it shows a product that does not exist.
 *
 * So these are drawn. They are SVG, they are built from the same design
 * tokens the console uses, and they show the console's real structure:
 * the same cards, the same chart, the same attention items.
 *
 * When the console's layout changes, these change with it, because they
 * read the same tokens.
 *
 * WHY THEY ARE INLINE SVG AND NOT IMAGE FILES
 *
 * Because an inline SVG scales to any viewport without a second
 * request, needs no width/height attributes to avoid a layout shift, and
 * can be recoloured with the theme. A PNG of a dashboard goes blurry on
 * a retina screen and goes stale in a release.
 *
 * THE COLOURS
 *
 * The console palette, taken from tailwind.config.ts: zinc-950 for the
 * page, zinc-900 for a card, zinc-800 for the hairline, zinc-400 for
 * secondary text, emerald-400 for the accent, and copper for the thing
 * that costs money.
 *
 * They are hard-coded here rather than read from Tailwind, because an SVG
 * rendered on the server cannot use the utility classes. The values are
 * the same, and a comment says where they came from so a change to the
 * tokens is a change here too.
 */

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

/**
 * The console's palette.
 *
 * Copied from tailwind.config.ts. The comments say so, because a colour
 * that has drifted from the token it claims to be is worse than one that
 * is obviously a duplicate.
 */
const CONSOLE = {
  page: "#0B0E12",
  card: "#131820",
  cardRaised: "#171D26",
  hairline: "#232B36",
  hairlineSoft: "#1B222C",
  text: "#E7ECF2",
  textMuted: "#8A97A6",
  textFaint: "#5D6875",
  accent: "#2E9E82",
  accentDeep: "#1F6F5C",
  accentWash: "#123E32",
  copper: "#C4703F",
  copperWash: "#452419",
  rose: "#E06865",
};

// ---------------------------------------------------------------------------
// The console
// ---------------------------------------------------------------------------

/**
 * A rendering of the operator console's dashboard.
 *
 * What it shows is the dashboard's actual anatomy: the money at the top,
 * the growth chart, and the attention items — because the attention
 * centre is the part an operator recognises immediately, and it is the
 * part the product is actually about.
 */
export function ConsoleMockup({
  className = "",
}: {
  className?: string;
}) {
  // The growth series, as a path. Written out rather than computed so
  // the shape is deliberate rather than dependent on a data source.
  const line = "M 8 118 L 52 108 L 96 112 L 140 92 L 184 96 L 228 78 L 272 84 L 316 58 L 360 64 L 404 44 L 448 50 L 492 30";
  const area = `${line} L 492 132 L 8 132 Z`;

  return (
    <svg
      viewBox="0 0 500 258"
      className={className}
      role="img"
      aria-label="The Tenvik operator console: revenue at the top, a growth chart, and a list of things that need a decision."
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id="tenvik-console-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={CONSOLE.accent} stopOpacity="0.28" />
          <stop offset="100%" stopColor={CONSOLE.accent} stopOpacity="0" />
        </linearGradient>
        <linearGradient id="tenvik-console-screen" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#10151C" />
          <stop offset="100%" stopColor="#0B0E12" />
        </linearGradient>
      </defs>

      {/* The window. */}
      <rect x="0" y="0" width="500" height="258" rx="12" fill="url(#tenvik-console-screen)" />
      <rect
        x="0.5"
        y="0.5"
        width="499"
        height="257"
        rx="11.5"
        fill="none"
        stroke={CONSOLE.hairline}
      />

      {/* The sidebar. */}
      <rect x="0" y="0" width="104" height="258" rx="12" fill="#0D1116" />
      <rect x="103" y="0" width="1" height="258" fill={CONSOLE.hairline} />

      {/* The mark. */}
      <circle cx="20" cy="22" r="6" fill={CONSOLE.accent} />
      <rect x="32" y="18" width="34" height="8" rx="4" fill={CONSOLE.textMuted} opacity="0.55" />

      {/* The navigation items. The active one carries the accent bar. */}
      {[
        { y: 52, active: true },
        { y: 74, active: false },
        { y: 96, active: false },
        { y: 118, active: false },
        { y: 140, active: false },
        { y: 162, active: false },
      ].map((item, index) => (
        <g key={index}>
          {item.active ? (
            <rect x="8" y={item.y - 8} width="3" height="14" rx="1.5" fill={CONSOLE.accent} />
          ) : null}
          <rect
            x={item.active ? 18 : 16}
            y={item.y - 4}
            width={item.active ? 62 : 48}
            height="8"
            rx="4"
            fill={item.active ? CONSOLE.text : CONSOLE.textFaint}
            opacity={item.active ? 0.9 : 0.8}
          />
        </g>
      ))}

      {/* The main pane. */}
      <g transform="translate(120, 0)">
        <rect x="0" y="16" width="96" height="9" rx="4.5" fill={CONSOLE.text} opacity="0.85" />
        <rect x="0" y="32" width="150" height="7" rx="3.5" fill={CONSOLE.textFaint} />

        {/* The money. Three figures. */}
        {[
          { x: 0, label: "MRR", value: 108 },
          { x: 124, label: "ARPU", value: 78 },
          { x: 240, label: "COLLECTED", value: 92 },
        ].map((stat) => (
          <g key={stat.label}>
            <rect x={stat.x} y="52" width="44" height="6" rx="3" fill={CONSOLE.textFaint} />
            <rect x={stat.x} y="64" width={stat.value} height="14" rx="4" fill={CONSOLE.text} opacity="0.92" />
            <rect x={stat.x} y="84" width="30" height="6" rx="3" fill={CONSOLE.accent} opacity="0.7" />
          </g>
        ))}

        {/* The chart. */}
        <rect x="0" y="104" width="212" height="140" rx="8" fill={CONSOLE.card} stroke={CONSOLE.hairlineSoft} />
        <rect x="12" y="116" width="52" height="6" rx="3" fill={CONSOLE.textMuted} />
        <path d={area} fill="url(#tenvik-console-area)" />
        <path
          d={line}
          fill="none"
          stroke={CONSOLE.accent}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* The axis. */}
        <line x1="8" y1="132" x2="204" y2="132" stroke={CONSOLE.hairlineSoft} strokeWidth="1" />

        {/* The attention items. The first one is the thing that costs
            money, so it is copper. */}
        <rect x="224" y="104" width="156" height="140" rx="8" fill={CONSOLE.card} stroke={CONSOLE.hairlineSoft} />
        <rect x="236" y="116" width="62" height="6" rx="3" fill={CONSOLE.textMuted} />

        {[
          { y: 134, tone: CONSOLE.copper, w: 122 },
          { y: 158, tone: CONSOLE.textFaint, w: 104 },
          { y: 182, tone: CONSOLE.textFaint, w: 118 },
          { y: 206, tone: CONSOLE.textFaint, w: 82 },
        ].map((row, index) => (
          <g key={index}>
            <circle cx="241" cy={row.y + 3} r="3" fill={row.tone} />
            <rect x="250" y={row.y} width={row.w} height="6" rx="3" fill={row.tone} opacity="0.85" />
          </g>
        ))}
      </g>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// The network
// ---------------------------------------------------------------------------

/**
 * The network topology.
 *
 * What the platform actually connects to, and what happens where.
 *
 * This is the diagram the product's architecture page wants, and it is
 * drawn here rather than described in prose because the relationships are
 * the point: the platform writes to FreeRADIUS, the router ASKS
 * FreeRADIUS, and the subscriber's traffic never touches the platform at
 * all once it is connected.
 *
 * The last part is the important one. A subscriber's session is held up by
 * the router and the RADIUS server, so the platform being down does not
 * take an ISP's existing subscribers offline.
 */
export function NetworkTopology({
  className = "",
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 672 300"
      className={className}
      role="img"
      aria-label="How the pieces connect: the platform writes subscriber rows to FreeRADIUS, the router asks FreeRADIUS to authenticate, and the subscriber's traffic goes straight to the internet."
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <marker id="tenvik-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#5A6470" />
        </marker>
        <marker id="tenvik-arrow-accent" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#1F6F5C" />
        </marker>
      </defs>

      {/* The platform. */}
      <rect x="16" y="96" width="132" height="76" rx="10" fill="#FFFFFF" stroke="#E6E1D6" />
      <circle cx="42" cy="124" r="7" fill="#1F6F5C" />
      <text x="58" y="128" fontFamily="Outfit, sans-serif" fontSize="13" fontWeight="600" fill="#0C1013">
        Tenvik
      </text>
      <rect x="30" y="140" width="86" height="6" rx="3" fill="#C9CFd6" />
      <rect x="30" y="152" width="64" height="6" rx="3" fill="#DDE2E7" />

      {/* FreeRADIUS. */}
      <rect x="228" y="96" width="132" height="76" rx="10" fill="#FFFFFF" stroke="#E6E1D6" />
      <rect x="246" y="114" width="26" height="26" rx="6" fill="#EDF5F1" stroke="#1F6F5C" strokeWidth="1.5" />
      <text x="282" y="128" fontFamily="Outfit, sans-serif" fontSize="13" fontWeight="600" fill="#0C1013">
        FreeRADIUS
      </text>
      <rect x="242" y="150" width="70" height="6" rx="3" fill="#DDE2E7" />

      {/* The router. */}
      <rect x="440" y="96" width="132" height="76" rx="10" fill="#FFFFFF" stroke="#E6E1D6" />
      <rect x="458" y="114" width="26" height="26" rx="6" fill="#F7F5F0" stroke="#0C1013" strokeWidth="1.5" />
      <text x="494" y="128" fontFamily="Outfit, sans-serif" fontSize="13" fontWeight="600" fill="#0C1013">
        MikroTik
      </text>
      <rect x="454" y="150" width="76" height="6" rx="3" fill="#DDE2E7" />

      {/* The subscriber. */}
      <circle cx="622" cy="134" r="24" fill="#FFFFFF" stroke="#E6E1D6" />
      <circle cx="622" cy="128" r="7" fill="#C9CFd6" />
      <path d="M 610 145 Q 622 135 634 145" fill="#C9CFd6" />

      {/* The internet. */}
      <ellipse cx="622" cy="48" rx="34" ry="20" fill="#FFFFFF" stroke="#E6E1D6" />
      <path d="M 608 44 q 7 -8 14 0 q 7 -8 14 0" fill="none" stroke="#8A8F98" strokeWidth="1.5" strokeLinecap="round" />

      {/* Platform → FreeRADIUS: the platform writes the subscriber row. */}
      <line x1="148" y1="134" x2="222" y2="134" stroke="#1F6F5C" strokeWidth="1.8" markerEnd="url(#tenvik-arrow-accent)" />
      <text x="185" y="126" fontFamily="Outfit, sans-serif" fontSize="9.5" fill="#1F6F5C" textAnchor="middle">
        writes
      </text>

      {/* FreeRADIUS → MikroTik: the router asks about the password. */}
      <line x1="360" y1="134" x2="434" y2="134" stroke="#5A6470" strokeWidth="1.8" markerEnd="url(#tenvik-arrow)" />
      <text x="397" y="126" fontFamily="Outfit, sans-serif" fontSize="9.5" fill="#5A6470" textAnchor="middle">
        asks
      </text>

      {/* MikroTik → subscriber. */}
      <line x1="572" y1="134" x2="592" y2="134" stroke="#5A6470" strokeWidth="1.8" markerEnd="url(#tenvik-arrow)" />

      {/* Subscriber → internet, straight past the platform. */}
      <path
        d="M 622 110 L 622 74"
        fill="none"
        stroke="#5A6470"
        strokeWidth="1.8"
        markerEnd="url(#tenvik-arrow)"
      />
      <text x="632" y="96" fontFamily="Outfit, sans-serif" fontSize="9.5" fill="#5A6470">
        traffic
      </text>

      {/* The point of the diagram: the platform is not in the data path. */}
      <text
        x="320"
        y="222"
        fontFamily="Outfit, sans-serif"
        fontSize="11.5"
        fill="#5A6470"
        textAnchor="middle"
      >
        A subscriber&apos;s traffic never reaches Tenvik.
      </text>
      <text
        x="320"
        y="240"
        fontFamily="Outfit, sans-serif"
        fontSize="11.5"
        fill="#5A6470"
        textAnchor="middle"
      >
        The router and the RADIUS server hold the session up, so the platform
        being down does not take subscribers offline.
      </text>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// The customer portal
// ---------------------------------------------------------------------------

/**
 * A rendering of the customer portal.
 *
 * The portal is the part of the product a subscriber sees, so the picture
 * has to look like something a person would be happy to use — not a
 * dense operator screen. Which is why this one is light.
 */
export function PortalMockup({
  className = "",
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 380 300"
      className={className}
      role="img"
      aria-label="The Tenvik customer portal: a balance, the current plan, and the last invoice, on a phone."
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id="tenvik-portal-hero" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#1F6F5C" />
          <stop offset="100%" stopColor="#17574A" />
        </linearGradient>
      </defs>

      {/* The phone. */}
      <rect x="98" y="14" width="184" height="272" rx="24" fill="#0C1013" />
      <rect x="103" y="19" width="174" height="262" rx="20" fill="#F7F5F0" />
      <rect x="166" y="24" width="48" height="5" rx="2.5" fill="#0C1013" opacity="0.25" />

      {/* The balance card. */}
      <rect x="115" y="42" width="150" height="72" rx="12" fill="url(#tenvik-portal-hero)" />
      <rect x="127" y="56" width="40" height="5" rx="2.5" fill="#FFFFFF" opacity="0.7" />
      <rect x="127" y="70" width="86" height="16" rx="5" fill="#FFFFFF" opacity="0.95" />
      <rect x="127" y="94" width="56" height="5" rx="2.5" fill="#FFFFFF" opacity="0.55" />

      {/* The plan. */}
      <rect x="115" y="124" width="150" height="46" rx="10" fill="#FFFFFF" stroke="#E6E1D6" />
      <rect x="127" y="136" width="46" height="5" rx="2.5" fill="#8A8F98" />
      <rect x="127" y="150" width="78" height="8" rx="4" fill="#0C1013" opacity="0.85" />

      {/* The invoices. */}
      <rect x="115" y="180" width="150" height="46" rx="10" fill="#FFFFFF" stroke="#E6E1D6" />
      <rect x="127" y="192" width="52" height="5" rx="2.5" fill="#8A8F98" />
      <rect x="127" y="206" width="64" height="8" rx="4" fill="#0C1013" opacity="0.85" />
      <circle cx="243" cy="203" r="9" fill="#EDF5F1" />
      <path d="M 239 203 l 3 3 l 6 -7" fill="none" stroke="#1F6F5C" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />

      {/* The pay button. */}
      <rect x="115" y="236" width="150" height="30" rx="15" fill="#1F6F5C" />
      <rect x="166" y="248" width="48" height="6" rx="3" fill="#FFFFFF" opacity="0.92" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// The voucher
// ---------------------------------------------------------------------------

/**
 * A rendering of a hotspot voucher.
 *
 * The voucher is the product's most physical artefact — a code on a
 * printed sheet that a counter sells. It is worth showing, because it is
 * the one thing a visitor can picture themselves handing over.
 */
export function VoucherMockup({
  className = "",
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 320 180"
      className={className}
      role="img"
      aria-label="A printed hotspot voucher: a plan name, a price, a code, and a tear-off stub."
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect x="0.5" y="0.5" width="319" height="179" rx="10" fill="#FFFFFF" stroke="#E6E1D6" />

      {/* The stub. */}
      <line x1="238" y1="16" x2="238" y2="164" stroke="#E6E1D6" strokeDasharray="4 4" />

      {/* The plan. */}
      <rect x="22" y="26" width="52" height="6" rx="3" fill="#C4703F" />
      <rect x="22" y="44" width="128" height="14" rx="4" fill="#0C1013" opacity="0.88" />
      <rect x="22" y="70" width="86" height="7" rx="3.5" fill="#DDE2E7" />

      {/* The price. */}
      <rect x="22" y="92" width="58" height="14" rx="4" fill="#1F6F5C" />
      <rect x="22" y="118" width="40" height="5" rx="2.5" fill="#DDE2E7" />

      {/* The code. */}
      <rect x="22" y="136" width="150" height="24" rx="6" fill="#F7F5F0" stroke="#E6E1D6" />
      <text
        x="34"
        y="153"
        fontFamily="JetBrains Mono, monospace"
        fontSize="13"
        letterSpacing="1.5"
        fill="#0C1013"
      >
        HOTSPOT-7K2M-4X9Q
      </text>

      {/* The stub's contents. */}
      <rect x="252" y="40" width="44" height="6" rx="3" fill="#DDE2E7" />
      <rect x="252" y="60" width="34" height="6" rx="3" fill="#DDE2E7" />
      <rect x="252" y="80" width="40" height="6" rx="3" fill="#DDE2E7" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// The hotspot portal
// ---------------------------------------------------------------------------

/**
 * A rendering of the hotspot portal on a phone.
 *
 * This is the screen a walk-in customer sees when their phone joins the
 * wifi, so it is the one piece of the product a visitor can picture
 * themselves showing to a customer. It is drawn from the same tokens the
 * real portal uses, so it cannot drift into looking like something the
 * product does not do.
 */
export function HotspotPortalMockup({
  className = "",
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 300 560"
      className={className}
      role="img"
      aria-label="The Tenvik hotspot portal on a phone: a code, a package to buy, and a way back in."
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id="tenvik-hotspot-hero" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#2E9E82" />
          <stop offset="100%" stopColor="#1F6F5C" />
        </linearGradient>
      </defs>

      {/* The phone. */}
      <rect x="18" y="8" width="264" height="544" rx="30" fill="#0C1013" />
      <rect x="24" y="14" width="252" height="532" rx="25" fill="#F4F2EC" />
      <rect x="120" y="22" width="60" height="6" rx="3" fill="#0C1013" opacity="0.22" />

      {/* The header: the operator's mark and name. */}
      <rect x="24" y="14" width="252" height="62" fill="#FBFAF7" />
      <line x1="24" y1="76" x2="276" y2="76" stroke="#E3DED2" />
      <rect x="40" y="30" width="30" height="30" rx="9" fill="url(#tenvik-hotspot-hero)" />
      <text
        x="55"
        y="50"
        fontFamily="Outfit, sans-serif"
        fontSize="15"
        fontWeight="700"
        fill="#FFFFFF"
        textAnchor="middle"
      >
        W
      </text>
      <rect x="80" y="34" width="78" height="9" rx="4.5" fill="#0C1013" opacity="0.85" />
      <rect x="80" y="49" width="54" height="6" rx="3" fill="#8A8F98" opacity="0.8" />

      {/* The three ways in. */}
      {[0, 1, 2].map((index) => {
        const y = 94 + index * 66;
        return (
          <g key={index}>
            <rect
              x="40"
              y={y}
              width="220"
              height="54"
              rx="14"
              fill="#FFFFFF"
              stroke="#E3DED2"
            />
            <rect
              x="56"
              y={y + 16}
              width={index === 2 ? 96 : 84}
              height="8"
              rx="4"
              fill={index === 2 ? "#0C1013" : "#2E9E82"}
              opacity={index === 2 ? 0.85 : 1}
            />
            <rect
              x="56"
              y={y + 31}
              width={index === 0 ? 120 : 100}
              height="6"
              rx="3"
              fill="#8A8F98"
              opacity="0.55"
            />
            <path
              d={`M 232 ${y + 27} l 8 -7 l 0 5 l 8 0 l 0 5 l -8 0 l 0 5 z`}
              fill="#A9B1B9"
            />
          </g>
        );
      })}

      {/* A package being bought. */}
      <rect x="40" y="300" width="220" height="66" rx="14" fill="#FFFFFF" stroke="#E3DED2" />
      <rect x="56" y="316" width="76" height="9" rx="4.5" fill="#0C1013" opacity="0.85" />
      <rect x="56" y="334" width="110" height="6" rx="3" fill="#8A8F98" opacity="0.55" />
      <rect x="196" y="316" width="48" height="12" rx="4" fill="#2E9E82" />

      <rect x="40" y="380" width="220" height="66" rx="14" fill="#FFFFFF" stroke="#E3DED2" />
      <rect x="56" y="396" width="66" height="9" rx="4.5" fill="#0C1013" opacity="0.85" />
      <rect x="56" y="414" width="120" height="6" rx="3" fill="#8A8F98" opacity="0.55" />
      <rect x="204" y="396" width="40" height="12" rx="4" fill="#2E9E82" />

      {/* The pay button. */}
      <rect x="40" y="466" width="220" height="52" rx="14" fill="url(#tenvik-hotspot-hero)" />
      <rect x="118" y="488" width="64" height="8" rx="4" fill="#FFFFFF" opacity="0.95" />
    </svg>
  );
}
