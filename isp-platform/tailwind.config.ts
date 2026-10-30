import type { Config } from "tailwindcss";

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
    extend: {
      colors: {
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

      fontFamily: {
        display: ['"DM Serif Display"', "Georgia", "serif"],
        sans: ["Outfit", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ['"JetBrains Mono"', "ui-monospace", "Menlo", "monospace"],
      },

      boxShadow: {
        // Diffusion only. Structure comes from hairlines, not from shadows.
        card: "0 1px 2px rgba(12,16,19,.04), 0 8px 24px -12px rgba(12,16,19,.10)",
        lift: "0 2px 4px rgba(12,16,19,.05), 0 16px 40px -16px rgba(12,16,19,.18)",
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
