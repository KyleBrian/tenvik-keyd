/**
 * The mechanical part of the console redesign.
 *
 * Every rule here is a rule the kit already follows, applied to the places
 * that were written before the kit existed. It is a script rather than
 * thirty hand edits because the same string appears in thirty places and
 * a hand edit misses two of them.
 *
 *   node scripts/console-sweep.mjs          # dry run — list what would change
 *   node scripts/console-sweep.mjs --write  # apply
 */

import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const WRITE = process.argv.includes("--write");

/**
 * Where the sweep runs.
 *
 * The console and the customer portal are one product on one token system,
 * so both are swept. The marketing site is NOT: it has its own editorial
 * type system and its own paper, and the console's rules do not apply to
 * a photograph with a headline on it.
 */
const ROOTS = ["app/dashboard", "app/portal", "components"];

/** Files that are hand-tuned and must not be rewritten by a script. */
const SKIP = new Set([
  "components/ui.tsx",
  "components/site.tsx",
  "components/site-nav.tsx",
  "components/contact-form.tsx",
  "components/operator-signin.tsx",
  "components/access-console.tsx",
  "components/access-account-create-form.tsx",
  "components/access-account-actions.tsx",
  "components/site-auth.tsx",
  // A vendored shadcn primitive that this project does not import. It
  // speaks a different token language (`bg-primary`, `border-border`),
  // so sweeping it would be rewriting a file nobody uses.
  "components/ui/button.tsx",
]);

const RULES = [
  // Opaque surfaces.
  //
  // THE ONE THAT MATTERED. Every console card was white at 40% OPACITY
  // over a sage ground, which resolved to a colour almost identical to the
  // ground itself. The console had no surface — only two shades of the
  // same green. This is why the cards never read as cards.
  [/bg-zinc-900\/\d+/g, "bg-zinc-900"],
  [/bg-zinc-950\/\d+/g, "bg-zinc-950"],

  // One radius. Ten pixels, everywhere.
  [/\brounded-2xl\b/g, "rounded-panel"],
  [/\brounded-xl\b/g, "rounded-panel"],
  [/\brounded-lg\b/g, "rounded-panel"],

  // The stray cyan. Green is the accent; a neutral tag is neutral.
  [/text-sky-400/g, "text-zinc-500"],
  [/text-sky-300/g, "text-zinc-400"],
  [/border-sky-500\/20/g, "border-zinc-800"],
  [/bg-sky-500\/5/g, "bg-zinc-900"],

  // The accent steps.
  //
  // `emerald-400` is the step that CARRIES WORDS — 5.4:1 on white in the
  // light theme and 5.06:1 on the dark card in the dark one — so it is
  // left alone. `emerald-500` is the step that FILLS a button, because it
  // has to carry the button's own white label.
  //
  // Amber and rose have no such split: their 500 step carries words in
  // both themes, so those move up.
  [/text-amber-400/g, "text-amber-500"],
  [/text-rose-400/g, "text-rose-500"],

  // The primary button. Flat, and on the step that carries white text.
  [/hover:bg-emerald-600/g, "hover:bg-emerald-700"],
  [/bg-emerald-600/g, "bg-emerald-500"],

  // Archivo is the marketing site's statement face. It is not a console
  // face, and a condensed face at 15px reads as an equipment label.
  [/\bfont-display\b/g, "font-sans"],

  // THE UPPERCASE EYEBROW.
  //
  // An 11.5px uppercase tracked label over a column of figures is the
  // dev-tool signal. A 12px muted label is a table header. This is the
  // single most common thing in the console and the loudest.
  [
    /text-\[11\.5px\] font-semibold uppercase tracking-\[0\.07em\] text-zinc-500/g,
    "text-[13px] text-zinc-500",
  ],
  [
    /text-\[11\.5px\] font-semibold uppercase tracking-\[0\.1em\] text-zinc-500/g,
    "text-[13px] text-zinc-500",
  ],
  [
    /text-\[11px\] font-semibold uppercase tracking-\[0\.08em\] text-zinc-600/g,
    "text-[13px] text-zinc-600",
  ],

  // Labels: 13px muted, not 12px medium-weight.
  [/text-xs font-medium text-zinc-400/g, "text-[13px] text-zinc-500"],

  // Small faint text, lifted to the size it is actually read at.
  [/text-\[11px\] text-zinc-500/g, "text-[12px] text-zinc-500"],
];

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(tsx|ts)$/.test(entry)) out.push(full);
  }
  return out;
}

let changed = 0;

for (const root of ROOTS) {
  for (const file of walk(root)) {
    if (SKIP.has(file)) continue;
    const before = readFileSync(file, "utf8");
    let after = before;
    for (const [pattern, replacement] of RULES) {
      after = after.replace(pattern, replacement);
    }
    if (after !== before) {
      changed++;
      console.log(`  ${file}`);
      if (WRITE) writeFileSync(file, after);
    }
  }
}

console.log(
  `\n${changed} file(s) ${WRITE ? "changed" : "would change"} out of ${
    ROOTS.length
  } roots.`,
);
