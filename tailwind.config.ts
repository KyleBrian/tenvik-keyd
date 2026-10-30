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

      // The console's dark surfaces. Blue-black rather than neutral grey:
      // a warm grey reads as "unfinished", a blue-black reads as a room
      // with the lights off.
      zinc: {
        50: "#F5F7F9",
        100: "#EAEEF2",
        200: "#D2D9E2",
        300: "#AFB9C6",
        400: "#8591A0",
        500: "#657180",
        600: "#4D5866",
        700: "#3E4753",
        800: "#2A323C",
        900: "#181F27",
        950: "#0C1116",
      },

      // Viridian, at the lightness steps the console actually uses.
      emerald: {
        50: "#EEF8F4",
        100: "#D5EEE3",
        200: "#A9DCC7",
        300: "#76C5A7",
        400: "#45AC87",
        500: "#25936D",
        600: "#187658",
        700: "#155E48",
        800: "#144B3A",
        900: "#123E32",
      },

      // Light surfaces.
      bone: "#F7F5F0",
      paper: "#FFFFFF",
      hair: "#E6E1D6",
      ink: {
        DEFAULT: "#0C1013",
        muted: "#5A6470",
        faint: "#8A8F98",
      },

      // The one accent. Deep viridian: the product is about money that
      // lands, and money that does not.
      viridian: {
        DEFAULT: "#1F6F5C",
        dark: "#17574A",
        light: "#2E9E82",
        wash: "#EDF5F1",
      },

      // Copper is the attention colour. It marks the things that cost the
      // reader money: a dunning notice, a throttle, a warning. It is never
      // decoration.
      copper: {
        DEFAULT: "#C4703F",
        wash: "#FAF1EA",
      },
    },
    extend: {
      fontFamily: {
        display: ['"DM Serif Display"', "Georgia", "serif"],
        sans: ["Outfit", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ['"JetBrains Mono"', "ui-monospace", "Menlo", "monospace"],
      },

      boxShadow: {
        // Diffusion only. Structure comes from hairlines, not from shadows.
        card: "0 1px 2px rgba(12,16,19,.04), 0 8px 24px -12px rgba(12,16,19,.10)",
        lift: "0 2px 4px rgba(12,16,19,.05), 0 16px 40px -16px rgba(12,16,19,.18)",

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
