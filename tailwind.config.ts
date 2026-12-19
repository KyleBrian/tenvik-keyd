import type { Config } from "tailwindcss";
import tailwindColors from "tailwindcss/colors";

/**
 * Tailwind's own palette, named one by one.
 *
 * The deprecated aliases — `lightBlue`, `warmGray`, `trueGray`, `coolGray`,
 * `blueGray` — are defined as getters that print a warning when they are
 * read. Spreading the whole palette object touches every one of them, so the
 * list is written out instead: nothing here uses those names, and a build
 * should not print a warning that somebody then has to read.
 */
const PALETTE = {
  slate: tailwindColors.slate,
  gray: tailwindColors.gray,
  zinc: tailwindColors.zinc,
  neutral: tailwindColors.neutral,
  stone: tailwindColors.stone,
  red: tailwindColors.red,
  orange: tailwindColors.orange,
  amber: tailwindColors.amber,
  yellow: tailwindColors.yellow,
  lime: tailwindColors.lime,
  green: tailwindColors.green,
  emerald: tailwindColors.emerald,
  teal: tailwindColors.teal,
  cyan: tailwindColors.cyan,
  sky: tailwindColors.sky,
  blue: tailwindColors.blue,
  indigo: tailwindColors.indigo,
  violet: tailwindColors.violet,
  purple: tailwindColors.purple,
  fuchsia: tailwindColors.fuchsia,
  pink: tailwindColors.pink,
  rose: tailwindColors.rose,
};

/**
 * A colour that follows the theme.
 *
 * The console's four scales — the surface greys, the brand green, the
 * attention copper and the danger red — are the same four ramps in both
 * themes, but their VALUES are not: a hairline that reads on white paper
 * disappears on a near-black screen, and a text colour that is legible on
 * one is a smear on the other.
 *
 * So each step points at a CSS variable, and the variables are set per
 * theme. The class names in the markup never change — `bg-zinc-900` is
 * still the card surface, in both themes — which means a page written
 * against the console keeps working when the theme flips under it.
 *
 * The brightness rule: the light theme is the DEFAULT, because the people
 * using this are people, in an office, in daylight, showing the screen to
 * somebody else. Dark is there for the 2am shift, not as the house style.
 */
const themed = (scale: string, step: number) =>
  `rgb(var(--c-${scale}-${step}) / <alpha-value>)`;

const themedScale = (scale: string, steps: number[]) =>
  Object.fromEntries(steps.map((step) => [step, themed(scale, step)]));

/**
 * The Tenvik design tokens.
 *
 * There is one accent, and it is the same accent everywhere. Everything else
 * earns its place by being quiet.
 *
 * `bone`, `paper`, `hair` and `ink` are the light surfaces — the marketing
 * site and the customer portal. The console keeps its own dark palette,
 * because a NOC tool at 2am should not be a lamp pointed at the wall.
 *
 * The rules behind these values live in the tenvik-brand skill.
 */
const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    // Tailwind's defaults, with two scales replaced.
    //
    // The console used Tailwind's `zinc` and `emerald` — the default greys
    // and the default green. The default green is not the brand's green:
    // the brand's green is viridian, and having two greens in one product
    // is how a marketing site and an operator console end up looking like
    // two different products.
    //
    // So the palettes are replaced here rather than the class names. Every
    // `zinc-900` and every `emerald-400` in the console becomes the brand
    // colour without touching a line of markup, and there is exactly one
    // place where the palette is decided.
    colors: {
      ...PALETTE,

      // Tailwind's own white, black, transparent and current.
      //
      // `theme.colors` REPLACES the default palette instead of adding to
      // it. Without these four, every `text-white`, `bg-white`,
      // `bg-transparent` and `ring-white` in the codebase compiles to
      // nothing at all — the class is not in the stylesheet, and the
      // element silently falls back to the inherited colour.
      //
      // What that looks like in the product: a green button with dark
      // text on it, a card with no fill, a badge with no border. Nothing
      // throws, nothing warns, and every one of them is wrong.
      white: "#FFFFFF",
      black: "#000000",
      transparent: "transparent",
      current: "currentColor",

      // The console's dark surfaces. Blue-black rather than neutral grey:
      // a warm grey reads as "unfinished", a blue-black reads as a room
      // with the lights off.
      //
      // These are the brand's dark ramp, in order, on Tailwind's scale. The
      // scale is the mechanism; the values are the brand. So `zinc-900` IS
      // the brand's surface colour and `zinc-800` IS its hairline, and
      // there is exactly one place where the console's depth is decided.
      //
      // The two steps that carry text were set against WCAG AA on the card
      // surface (`zinc-900` over the page), not by eye:
      //
      //   zinc-400  #8A97A6   5.9:1   the workhorse secondary
      //   zinc-500  #7A8797   4.9:1   quiet, still readable
      //   zinc-600  #5D6875   3.3:1   faint — eyebrows and separators only
      //
      // `zinc-600` is not a body-text colour. It is the brand's "text
      // faint", and it is only legible at that size when it is not
      // information the reader needs.
      // The console's surfaces, themed.
      //
      // The step numbers mean the same thing in both themes:
      //
      //   950  the page ground
      //   900  a card or panel
      //   800  a hairline
      //   700  a stronger rule
      //   600  faint text — eyebrows, axis labels
      //   500  muted text
      //   400  secondary text
      //   100  headings
      //
      // In the light theme that ladder runs from paper to ink. In the dark
      // theme it runs from near-black to near-white. The markup does not
      // know which one it is in, and does not need to.
      zinc: themedScale("zinc", [
        50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950,
      ]),

      // Viridian, at the lightness steps the console actually uses.
      // `emerald-400` is the brand's lifted accent — the one the console
      // uses for the accent on dark, so it reads at the contrast the dark
      // surface needs.
      // The brand green, themed. `emerald-400` is the accent that carries
      // text, so it is the step that has to clear AA on the card surface in
      // both themes: on paper it is the deep viridian, on the dark panel it
      // is the lifted one.
      emerald: themedScale("emerald", [
        50, 100, 200, 300, 400, 500, 600, 700, 800, 900,
      ]),

      // The danger ramp. Tailwind's rose is a hot pink-red at 400 and 500,
      // which on a near-black surface reads as an alarm light rather than
      // a state. The brand has one danger colour, and it is quieter than
      // that: #E06865 on the console, #B0413E on the light pages.
      // The danger ramp, themed. Tailwind's rose at 400 and 500 is a hot
      // pink-red, which reads as an alarm light rather than a state; the
      // brand has one danger colour and it is quieter than that.
      rose: themedScale("rose", [
        50, 100, 200, 300, 400, 500, 600, 700, 800, 900,
      ]),

      // The attention ramp, which is copper.
      //
      // Copper is what the product is about when something is about to
      // cost the reader money: the dunning notice, the throttle, the
      // subscriber whose router is not wired yet. Tailwind's amber is a
      // bright yellow, which says "warning" in the way a hazard stripe
      // does. Copper says the same thing in the brand's voice.
      // The attention ramp, which is copper, themed.
      //
      // Copper is what the product is about when something is about to cost
      // the reader money: the dunning notice, the throttle, the subscriber
      // whose router is not wired yet. It is never decoration.
      amber: themedScale("amber", [
        50, 100, 200, 300, 400, 500, 600, 700, 800, 900,
      ]),

      // Light surfaces.
      //
      // LEDGER STOCK, NOT CREAM.
      //
      // The old ground was #F7F5F0 — a warm cream — and it was the single
      // biggest reason this site looked like every other SaaS site: warm
      // paper, a high-contrast serif and a terracotta accent is the default
      // answer, and a default answer is not an identity.
      //
      // This is a cool, faintly green stock instead — the colour of the
      // ruled paper a Kenyan office actually keeps its accounts on. It is
      // the ground the console's viridian belongs to, which is the point:
      // the site and the console are one product on one material.
      //
      // The three steps that carry text were checked against WCAG AA:
      //
      //   ink        #121815   15.9:1 on bone
      //   ink-muted  #4E5A52    6.4:1 on bone
      //   ink-faint  #657066    4.6:1 on bone — eyebrows, labels, captions
      //
      // `ink-faint` is the step that carries the site's connective tissue,
      // so it is legible rather than merely quiet.
      bone: "#EFF2EC",
      paper: "#FBFCFA",
      hair: "#DCE0D6",
      ink: {
        DEFAULT: "#121815",
        muted: "#4E5A52",
        faint: "#657066",
      },

      // The one accent. Deep viridian: the product is about money that
      // lands, and money that does not.
      viridian: {
        DEFAULT: "#2F5BFF",
        dark: "#1F47D6",
        light: "#5B8CFF",
        wash: "#E8F0FF",
      },

      // Copper is the attention colour. It marks the things that cost the
      // reader money: a dunning notice, a throttle, a warning. It is never
      // decoration.
      //
      // `deep` is the step to use when copper is TEXT rather than a fill or
      // a rule. The brand copper on the wash is 4.4:1, which is under the
      // threshold for 11px type; `deep` is 5.0:1 on the same ground.
      copper: {
        DEFAULT: "#C4703F",
        wash: "#F7EFE7",
        deep: "#9E5228",
      },

      // ---------------------------------------------------------------------
      // THE MARKETING SITE'S DARK GROUND.
      //
      // ONE BLOCK, ONE PLACE. Everything the public site looks like — the
      // ground, the panel, the hairline, the accent, the four chip colours —
      // is decided here and nowhere else. Change a value in this block and
      // every marketing page changes with it; no page owns a colour.
      //
      // WHY A SEPARATE NAMESPACE, AND NOT `bone`/`paper`
      //
      // Because `bone` and `paper` are not only the marketing site: the
      // customer portal is built on the same light surfaces, and it is a
      // product surface, not a brochure. Flipping those values would drag
      // the subscriber's phone screen into the redesign, which was not the
      // brief. So the site gets its own scale and the portal keeps its own.
      //
      // WHY NEAR-BLACK AND NOT THE OLD PAPER GROUND
      //
      // The site had a cool paper ground, a condensed grotesque and a green
      // accent. It was competent and it read like every other SaaS site.
      // The dark ground is not a fashion choice — it is what lets ONE
      // luminous accent carry the whole page, which is the arrangement the
      // design is built on: black ground, hairline structure, and colour
      // used only where something happens.
      //
      // The text steps were set against the ground rather than eyeballed:
      //
      //   ink     #F3F6FA   19.0:1   headings
      //   muted   #9AA4B2    8.1:1   body
      //   faint   #7A8391    5.3:1   eyebrows, labels, captions
      //   accent  #3BE0A4   12.0:1   the accent that carries words
      //   copper  #E08A4B    7.7:1   attention
      //
      // The accent is the brand's viridian, lifted for a black ground — the
      // same green the console calls emerald-300, one step further up, so
      // that it glows instead of sitting on the page.
      site: {
        ground: "#05060A",
        panel: "#0A0C12",
        raised: "#10141B",
        hair: "#1A1F29",
        rule: "#2B323E",
        ink: "#F3F6FA",
        muted: "#9AA4B2",
        faint: "#7A8391",
        accent: "#5B8CFF",
        accentLight: "#8FB0FF",
        accentDeep: "#2F5BFF",
        copper: "#E08A4B",
        blue: "#5B9DFF",
        magenta: "#FF6BA8",
        amber: "#FFB547",
      },
    },
    extend: {
      /**
       * A restrained interface type scale. Shared components use these
       * semantic steps rather than inventing a new pixel size per screen.
       */
      fontSize: {
        "ui-xs": ["0.75rem", { lineHeight: "1rem" }],
        "ui-sm": ["0.8125rem", { lineHeight: "1.25rem" }],
        "ui-base": ["0.875rem", { lineHeight: "1.375rem" }],
        "metric-md": ["1.5rem", { lineHeight: "1" }],
        "metric-lg": ["1.75rem", { lineHeight: "1" }],
      },

      /**
       * THE SPACING RHYTHM — the macOS model.
       *
       * The site used raw Tailwind padding utilities — `px-6`, `py-16`,
       * `md:py-20` — chosen page by page. That is how a layout ends up with
       * four different section paddings and nobody able to say which one is
       * right.
       *
       * These are Apple's macOS spacing values, which are the best-tested
       * model of "considered desktop software" available:
       *
       *   4px    the base grid — every value is a multiple of it
       *   20px   the window margin
       *   8px    between related controls
       *   20px   between groups
       *
       * The section rhythm is `clamp()` rather than a fixed value because a
       * fixed 112px reads as luxurious on a 1440px screen and as a waste on a
       * phone. One token gives both ends of the range.
       *
       * `control` is 36px and `control-touch` is 44px: macOS controls are
       * 22–28pt tall because a mouse is precise and a finger is not, so the
       * size follows the input device rather than the other way round.
       *
       * See the tenvik-brand skill, references/spacing.md.
       */
      spacing: {
        // The page's side margin. 20px on a phone, 32px on a desktop.
        gutter: "clamp(1.25rem, 3.5vw, 2rem)",
        // The vertical rhythm of a full section. 64px → 112px.
        section: "clamp(4rem, 7vw, 7rem)",
        // A hero block above the fold. 48px → 72px.
        "section-tight": "clamp(3rem, 5vw, 4.5rem)",
        // A compact control on a pointer device. macOS: 22–28pt.
        control: "2.25rem",
        // The same control under a finger. The 44px minimum.
        "control-touch": "2.75rem",
      },

      fontFamily: {
        // OUTFIT, FOR THE STATEMENTS.
        //
        // A plain grotesk at its normal width.
        //
        // The site had a serif, then a condensed grotesque at 87.5% width.
        // Both were display treatments, and both made every headline look
        // like a headline somebody had styled rather than a sentence
        // somebody had written. At the sizes these run, the condensed
        // setting also made the wordmark a shape rather than a name.
        //
        // Outfit at 600, at its normal width, is the least interesting
        // choice available and that is why it is the right one: it reads
        // as a sentence, it sets a long line without turning ragged, and
        // it does not ask the reader to admire the typeface.
        //
        // Self-hosted through next/font, so these read the CSS variables the
        // layout sets. A Google Fonts <link> is a render-blocking request to
        // another origin before the first paint; the variable is the same
        // face, served from here, with a metric-matched fallback.
        display: ["var(--font-display)", "Outfit", "ui-sans-serif", "system-ui", "sans-serif"],

        // FIGTREE FOR THE WORDS AND EVERYDAY FIGURES; IBM PLEX MONO
        // ONLY FOR TECHNICAL IDENTIFIERS AND MACHINE OUTPUT.
        //
        // Financial values use Figtree's tabular lining figures. The mono
        // face remains available for IP addresses, codes, logs and other
        // values where fixed-width glyphs improve inspection.
        //
        // Figtree is a UI sans — open, humanist and quiet at 12px, which is
        // the size this console runs its labels at. It replaced IBM Plex
        // Sans, which read as a document face rather than an interface
        // face. Outfit is the statement face on the marketing site.
        sans: ["var(--font-sans)", '"Figtree"', "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", '"IBM Plex Mono"', "ui-monospace", "Menlo", "monospace"],
      },

      boxShadow: {
        // Diffusion only. Structure comes from hairlines, not from shadows.
        // The tint is the new ink, so the shadow sits in the same colour
        // world as the paper it falls on.
        card: "0 1px 2px rgba(18,24,21,.04), 0 8px 24px -12px rgba(18,24,21,.10)",
        lift: "0 2px 4px rgba(18,24,21,.05), 0 16px 40px -16px rgba(18,24,21,.18)",

        // The console's own shadow, themed with everything else.
        //
        // On paper a card is lifted by a soft drop shadow. On the dark
        // panel it needs a glow at the edge instead, because a dark drop
        // shadow on a dark surface disappears and the card stops being a
        // card.
        console: "var(--shadow-console)",

        // The marketing site's shadows, on a near-black ground.
        //
        // A dark drop shadow on a dark ground is invisible, so these are
        // GLOWS: a ring of light around the edge of the thing, the way a
        // panel lit from behind would look. The accent glow is used on one
        // element per page — the thing the page is about.
        site: "0 0 0 1px rgba(255,255,255,.04), 0 24px 60px -30px rgba(0,0,0,.9)",
        "site-lift":
          "0 0 0 1px rgba(255,255,255,.07), 0 40px 80px -40px rgba(0,0,0,1)",
        "site-glow": "0 0 42px -6px rgba(59,224,164,.42)",
      },

      // THE SITE'S MOTION.
      //
      // Three movements, all of them either decorative or reversible. The
      // marquee is the only one that loops forever, and it is the one thing
      // on the page that is allowed to be noise — it is a rule of the
      // product, not information.
      keyframes: {
        marquee: {
          from: { transform: "translate3d(0,0,0)" },
          to: { transform: "translate3d(-50%,0,0)" },
        },
        "site-pulse": {
          "0%, 100%": { opacity: "0.35", transform: "scale(1)" },
          "50%": { opacity: "1", transform: "scale(1.35)" },
        },
        "site-sweep": {
          from: { transform: "translate3d(-120%,0,0)" },
          to: { transform: "translate3d(320%,0,0)" },
        },
      },
      animation: {
        marquee: "marquee 38s linear infinite",
        "site-pulse": "site-pulse 2.6s ease-in-out infinite",
        "site-sweep": "site-sweep 5.5s cubic-bezier(.4,0,.2,1) infinite",
      },

      borderRadius: {
        // The marketing site's panel — a bigger, softer corner, because the
        // site is a set of large photographs and the console is a sheet of
        // figures.
        card: "16px",

        // THE CONSOLE'S ONE RADIUS.
        //
        // Every console surface — panel, card, button, input, tile — is
        // 10px. One radius is most of what makes a product look deliberate:
        // a page where a panel is 16px, a button is 8px and a field is 10px
        // reads as three products assembled from three templates.
        panel: "10px",
      },

      maxWidth: {
        site: "1200px",
        measure: "68ch",
      },
    },
  },
  plugins: [],
};

export default config;
