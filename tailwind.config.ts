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
      zinc: {
        50: "#F7F9FB",
        100: "#EEF2F5",
        200: "#D5DDE5",
        300: "#B4BECC",
        400: "#8A97A6",
        500: "#7A8797",
        600: "#5D6875",
        700: "#47525F",
        800: "#232B36",
        900: "#131820",
        950: "#0B0E12",
      },

      // Viridian, at the lightness steps the console actually uses.
      // `emerald-400` is the brand's lifted accent — the one the console
      // uses for the accent on dark, so it reads at the contrast the dark
      // surface needs.
      emerald: {
        50: "#EEF8F4",
        100: "#D5EEE3",
        200: "#A9DCC7",
        300: "#46B899",
        400: "#2E9E82",
        500: "#25936D",
        600: "#187658",
        700: "#155E48",
        800: "#144B3A",
        900: "#123E32",
      },

      // The danger ramp. Tailwind's rose is a hot pink-red at 400 and 500,
      // which on a near-black surface reads as an alarm light rather than
      // a state. The brand has one danger colour, and it is quieter than
      // that: #E06865 on the console, #B0413E on the light pages.
      rose: {
        50: "#FBEEED",
        100: "#F6D9D8",
        200: "#EEB4B2",
        300: "#E68E8B",
        400: "#E06865",
        500: "#C95050",
        600: "#B0413E",
        700: "#8E3230",
        800: "#6E2725",
        900: "#4E1B1A",
      },

      // The attention ramp, which is copper.
      //
      // Copper is what the product is about when something is about to
      // cost the reader money: the dunning notice, the throttle, the
      // subscriber whose router is not wired yet. Tailwind's amber is a
      // bright yellow, which says "warning" in the way a hazard stripe
      // does. Copper says the same thing in the brand's voice.
      amber: {
        50: "#FAF1EA",
        100: "#F4E0D1",
        200: "#E9C0A1",
        300: "#DDA37C",
        400: "#D98B5A",
        500: "#C4703F",
        600: "#A85B31",
        700: "#86472A",
        800: "#653521",
        900: "#452419",
      },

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
        DEFAULT: "#1F6F5C",
        dark: "#17574A",
        light: "#2E9E82",
        wash: "#E8F1EC",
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
    },
    extend: {
      fontFamily: {
        // ARCHIVO, CONDENSED, FOR THE STATEMENTS.
        //
        // The site used a high-contrast serif for its headlines, which with
        // a warm ground made it read as every other software company. This
        // product is about records — a ledger, a journal, a receipt — and
        // the typeface of records is not a serif. It is the condensed
        // grotesque on an equipment label and the heading of an invoice.
        //
        // Archivo is variable, and the width axis is used: 87.5%, which is
        // `font-stretch-semi-condensed`. At the sizes these headlines run,
        // a narrow face lets a long sentence sit in a short measure without
        // the line breaks turning ragged.
        display: ["Archivo", "ui-sans-serif", "system-ui", "sans-serif"],

        // IBM Plex Sans for the words, IBM Plex Mono for the figures.
        //
        // One family in two voices, and the figures are the part that
        // matters: this product talks about money, so the numbers are set in
        // a mono with tabular figures, down to the ledger.
        sans: ['"IBM Plex Sans"', "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ['"IBM Plex Mono"', "ui-monospace", "Menlo", "monospace"],
      },

      boxShadow: {
        // Diffusion only. Structure comes from hairlines, not from shadows.
        // The tint is the new ink, so the shadow sits in the same colour
        // world as the paper it falls on.
        card: "0 1px 2px rgba(18,24,21,.04), 0 8px 24px -12px rgba(18,24,21,.10)",
        lift: "0 2px 4px rgba(18,24,21,.05), 0 16px 40px -16px rgba(18,24,21,.18)",

        // The console's own shadow: a lifted card against the near-black
        // needs a glow at the edge, because a dark drop shadow on a dark
        // surface disappears.
        console: "0 1px 0 rgba(255,255,255,.03) inset, 0 12px 32px -18px rgba(0,0,0,.9)",
      },

      borderRadius: {
        card: "16px",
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
