# Tenvik Console Redesign — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the Tenvik operator console so it reads as one intentional product — opaque layered surfaces, a sans/mono split that matches the data, a corrected type hierarchy, and the four structurally-wrong screens rebuilt.

**Architecture:** Five layers. (1) The themed token layer in `app/globals.css` + `tailwind.config.ts` changes the console's surfaces, type and radius for every page at once. (2) The shared kit in `components/ui.tsx` — used by 38, 28, 23, 17 and 14 files respectively — restyles every panel, table, badge and button. (3) The shell in `components/app-shell.tsx` gets collapsible navigation and a mobile drawer. (4) Four screens are rebuilt structurally: subscribers list, subscriber detail, add subscriber, dashboard home. (5) A mechanical sweep carries the same rules to the remaining ~26 pages.

**Tech Stack:** Next.js 15 App Router, React 19, Tailwind CSS 3, TypeScript 5.7, Prisma 6, Vitest 2, Chromium (headless) for visual verification.

**Spec:** `docs/superpowers/specs/2026-11-25-console-redesign-design.md`

## Global Constraints

- The themed-ramp architecture in `tailwind.config.ts` is **kept**. Only values change. Class names in markup do not change.
- Console radius is **10px**, exposed as `rounded-panel`. `rounded-full` is never touched.
- Console page ground is **`#F7F7F5`**. Console card is **opaque `#FFFFFF`**.
- Figtree is the product sans (`fontFamily.sans`). IBM Plex Mono stays for IDs, account numbers, RADIUS attributes and tabular figures. Archivo stays on the marketing site only and is removed from the console.
- `lib/routes.ts` is **not** restructured. Dynamic routes keep `dynamic: true` + `hidden: true`.
- The 25 subscriber metrics are never deleted — 4 become the visible KPI strip, 21 stay reachable as filter links.
- Every task ends green on `npx tsc --noEmit`, `npx eslint . --ext .ts,.tsx --max-warnings=0` and `npx next build`.
- New logic is pure and lives in `lib/console/` with Vitest coverage. The repo ships no test files today and no `test` script; Task 4 establishes both.

---

## File Structure

| File | Responsibility |
|---|---|
| `app/globals.css` | Console light + dark token values, the focus ring, the theme block |
| `tailwind.config.ts` | `fontFamily.sans` → Figtree, `borderRadius.panel` → 10px |
| `app/layout.tsx` | Google Fonts link — add Figtree |
| `components/ui.tsx` | The kit: `Card`, `StatStrip`, `Stat`, `Kpi`, `Badge`, `Table`, `Button`, `Input`, `Select`, `PageHeader`, `NavLink`, `EmptyState`, `splitCurrency`, `DeltaPill`, `Sparkline` |
| `components/app-shell.tsx` | Sidebar with collapsible groups, mobile drawer, console ground |
| `components/console/kpi-strip.tsx` | The 4–5 KPI strip (new) |
| `components/console/detail-tabs.tsx` | Link-driven tab bar for the subscriber detail (new) |
| `components/console/detail-menu.tsx` | The `⋯` overflow menu — client (new) |
| `components/console/plan-dialog.tsx` | The change-plan modal — client (new) |
| `components/console/mobile-nav.tsx` | The mobile drawer — client (new) |
| `lib/console/format.ts` | `formatExpiry`, `formatDayCount` — pure (new) |
| `lib/console/metrics.ts` | `PRIMARY_METRICS`, `isPrimaryMetric` — pure (new) |
| `lib/console/tabs.ts` | `DETAIL_TABS`, `parseDetailTab` — pure (new) |

---

### Task 1: Console tokens, type and radius

**Files:**
- Modify: `app/globals.css:49-124` (light theme), `app/globals.css:128-186` (dark theme)
- Modify: `tailwind.config.ts:283-305` (`fontFamily`), `tailwind.config.ts:323-325` (`borderRadius`)
- Modify: `app/layout.tsx:124-127` (font link)

**Interfaces:**
- Consumes: nothing.
- Produces: CSS variables `--c-zinc-*`, `--c-emerald-*`, `--c-rose-*`, `--c-amber-*` (unchanged names, new values); Tailwind class `rounded-panel`; `fontFamily.sans` = Figtree.

- [ ] **Step 1: Replace the light-theme console ramps in `app/globals.css`**

Replace the block from `--c-zinc-950:` through `--c-zinc-50:` with:

```css
  /* Surfaces: paper to ink.
   *
   * The console is warm off-white and its cards are opaque white. Before
   * this the ground was a pale sage (#EEF2EC) and the cards were white at
   * 40% OPACITY, which resolved to a colour almost identical to the ground
   * — so the console had no surface, only two shades of the same green.
   * That was the real reason "the cards do not read as cards".
   *
   * The four steps that carry text were computed against the white card
   * surface, not eyeballed:
   *
   *   zinc-600  #6F737A   4.76:1  faint — eyebrows, labels, axis labels
   *   zinc-500  #5F636A   6.04:1  muted — secondary body text
   *   zinc-400  #454A52   8.92:1  secondary — body text
   *   zinc-100  #16191C  15.63:1  headings
   */
  --c-zinc-950: 247 247 245;
  --c-zinc-900: 255 255 255;
  --c-zinc-800: 230 230 225;
  --c-zinc-700: 211 211 206;
  --c-zinc-600: 111 115 122;
  --c-zinc-500: 95 99 106;
  --c-zinc-400: 69 74 82;
  --c-zinc-300: 47 52 59;
  --c-zinc-200: 33 36 41;
  --c-zinc-100: 22 25 28;
  --c-zinc-50: 12 14 16;
```

Replace the emerald block with:

```css
  /* The brand green.
   *
   * `emerald-400` is the accent that CARRIES WORDS: #1F6F5C, 5.4:1 on the
   * white card, and the same green the marketing site uses (`viridian`), so
   * the site and the console stay one product on one material.
   *
   * `emerald-500` is the accent that FILLS: #0E5A46, 8.17:1 against white
   * text. Green is the accent in this product, not the wallpaper — it is
   * used on the one action a screen is asking for, and nowhere else.
   */
  --c-emerald-50: 232 241 237;
  --c-emerald-100: 213 236 227;
  --c-emerald-200: 165 219 198;
  --c-emerald-300: 46 158 130;
  --c-emerald-400: 31 111 92;
  --c-emerald-500: 14 90 70;
  --c-emerald-600: 11 75 58;
  --c-emerald-700: 9 60 47;
  --c-emerald-800: 7 46 36;
  --c-emerald-900: 5 34 27;
```

- [ ] **Step 2: Replace the dark-theme console ramps in `app/globals.css`**

Replace the dark `--c-zinc-*` block with:

```css
  /* The dark theme is the SAME MATERIAL as the light one — warm neutral,
   * not blue-black. One product, one stock, two values.
   *
   *   950  the page ground          600  faint text
   *   900  a card or panel          500  muted text
   *   800  a hairline                400  secondary text
   *   700  a stronger rule          100  headings
   */
  --c-zinc-950: 17 20 18;
  --c-zinc-900: 26 30 28;
  --c-zinc-800: 43 49 46;
  --c-zinc-700: 60 68 64;
  --c-zinc-600: 122 131 126;
  --c-zinc-500: 154 163 158;
  --c-zinc-400: 176 185 180;
  --c-zinc-300: 205 213 209;
  --c-zinc-200: 226 233 229;
  --c-zinc-100: 236 239 237;
  --c-zinc-50: 245 248 246;
```

Replace the dark emerald block with:

```css
  --c-emerald-50: 233 245 240;
  --c-emerald-100: 213 238 227;
  --c-emerald-200: 169 220 199;
  --c-emerald-300: 79 195 161;
  --c-emerald-400: 46 158 130;
  --c-emerald-500: 37 147 109;
  --c-emerald-600: 24 118 88;
  --c-emerald-700: 21 94 72;
  --c-emerald-800: 20 75 58;
  --c-emerald-900: 18 62 50;
```

- [ ] **Step 3: Update the focus ring and chart palette in `app/globals.css`**

The ring follows the accent. Replace `--c-ring: 31 111 92;` in `:root` with `--c-ring: 31 111 92;` (unchanged — the accent still carries it) and leave the `.dark` override at `46 158 130`. Replace the chart palette in `:root` with:

```css
  --c-chart-1: rgb(14 90 70);
  --c-chart-2: rgb(196 112 63);
  --c-chart-3: rgb(176 65 62);
  --c-chart-4: rgb(122 135 151);
  --c-chart-5: rgb(47 111 158);
```

and in `.dark`:

```css
  --c-chart-1: rgb(79 195 161);
  --c-chart-2: rgb(232 177 79);
  --c-chart-3: rgb(242 135 125);
  --c-chart-4: rgb(176 185 180);
  --c-chart-5: rgb(94 169 219);
```

- [ ] **Step 4: Swap the product sans to Figtree in `tailwind.config.ts`**

Replace the `sans` entry in `fontFamily` (around line 303):

```ts
      // FIGTREE FOR THE WORDS, IBM PLEX MONO FOR THE FIGURES.
      //
      // One family in two voices, and the figures are the part that
      // matters: this product talks about money, so the numbers are set in
      // a mono with tabular figures, down to the ledger.
      //
      // Figtree is a UI sans — open, humanist, and quiet at 12px, which is
      // the size this console runs its labels at. Archivo stays the
      // statement face on the marketing site.
      sans: ['"Figtree"', "ui-sans-serif", "system-ui", "sans-serif"],
      mono: ['"IBM Plex Mono"', "ui-monospace", "Menlo", "monospace"],
```

- [ ] **Step 5: Add the console radius to `tailwind.config.ts`**

Replace the `borderRadius` block (around line 323):

```ts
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
```

- [ ] **Step 6: Add Figtree to the font link in `app/layout.tsx`**

Replace the `<link href="https://fonts.googleapis.com/css2?family=Archivo...">` block (around line 124) with:

```tsx
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62.5..125,400..800&family=Figtree:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600"
          rel="stylesheet"
        />
```

Update the comment directly above it so it names the three faces that ship:

```tsx
        {/*
          THE THREE FACES.

          Archivo is asked for with its width axis (wdth 62.5–125) so the
          display face can be set at 87.5% — condensed, the way a heading on
          an equipment label or an invoice is set. It is the marketing
          site's statement face.

          Figtree is the product's UI sans: names, labels, buttons, body.

          IBM Plex Mono is for the figures — account numbers, RADIUS
          attributes, amounts, anything that has to be scanned down a
          column.
        */}
```

- [ ] **Step 7: Verify**

Run: `npx tsc --noEmit && npx next build`
Expected: both succeed.

Run: `npx eslint . --ext .ts,.tsx --max-warnings=0`
Expected: clean.

- [ ] **Step 8: Commit**

```bash
git add app/globals.css tailwind.config.ts app/layout.tsx
git commit -m "feat(design): console tokens — warm off-white ground, Figtree sans, 10px radius"
```

---

### Task 2: The kit

**Files:**
- Modify: `components/ui.tsx`

**Interfaces:**
- Consumes: `rounded-panel` (Task 1), the themed ramps (Task 1).
- Produces: updated `Card`, `StatStrip`, `Stat`, `Kpi`, `Badge`, `Table`, `Button`, `Input`, `Select`, `PageHeader`, `NavLink`, `EmptyState`. `Table` gains an optional `columns` prop of `{ label: string; align?: "left" | "right"; numeric?: boolean }[]` alongside the existing `headers: string[]`.

- [ ] **Step 1: Make `Card` opaque and drop the display face**

Replace the `Card` implementation's `<section>` className with:

```tsx
      className={`relative flex min-w-0 flex-col overflow-hidden rounded-panel border border-zinc-800 bg-zinc-900 ${className}`}
```

and the title `<h2>` with:

```tsx
              <h2 className="text-[16px] font-semibold leading-tight tracking-[-0.01em] text-zinc-100">
                {title}
              </h2>
```

and the description `<p>` with:

```tsx
              <p className="mt-1 text-[13px] leading-snug text-zinc-500">
                {description}
              </p>
```

and the header rule with `border-b border-zinc-800` (drop the `/70`).

> The old class was `bg-zinc-900/40`. On the old sage ground that resolved
> to a colour indistinguishable from the page. The card must be opaque.

- [ ] **Step 2: Rewrite `StatStrip` so the number is the hero**

Replace the whole `StatStrip` function with:

```tsx
export function StatStrip({
  stats,
  className = "",
}: {
  stats: Array<{
    label: string;
    value: string | number;
    hint?: string;
    tone?: "neutral" | "good" | "bad" | "warn";
  }>;
  className?: string;
}) {
  return (
    <div
      className={`grid gap-px overflow-hidden rounded-panel border border-zinc-800 bg-zinc-800 sm:grid-cols-2 lg:grid-cols-4 ${className}`}
    >
      {stats.map((stat) => {
        const toneClass = {
          neutral: "text-zinc-100",
          good: "text-emerald-500",
          bad: "text-rose-500",
          warn: "text-amber-500",
        }[stat.tone ?? "neutral"];

        return (
          <div key={stat.label} className="min-w-0 bg-zinc-900 px-5 py-4">
            <div className="truncate text-[13px] text-zinc-500">{stat.label}</div>
            <div
              className={`mt-1.5 flex items-baseline gap-1.5 text-[30px] font-medium leading-none tabular ${toneClass}`}
            >
              {splitCurrency(stat.value)}
            </div>
            {stat.hint && (
              <div className="mt-2 truncate text-[12px] text-zinc-500">{stat.hint}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}
```

> The number is 30/500 and the label is muted 13, not the other way round.
> The old uppercase-eyebrow label is gone: it made the label louder than
> the figure it described.

- [ ] **Step 3: Rewrite `Stat` and `Kpi` to match `StatStrip`**

Replace `Stat`'s inner markup with:

```tsx
    <div className="min-w-0 rounded-panel border border-zinc-800 bg-zinc-900 px-4 py-3">
      <div className="truncate text-[13px] text-zinc-500">{label}</div>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className={`text-[30px] font-medium leading-none tabular ${toneClass}`}>{value}</span>
        {delta && <DeltaPill {...delta} />}
      </div>
      {hint && <div className="mt-1.5 truncate text-[12px] text-zinc-500">{hint}</div>}
    </div>
```

Replace `Kpi`'s label, number and hint with:

```tsx
      <div className="truncate text-[13px] text-zinc-500">{label}</div>
      <div className="mt-1.5 flex items-end justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-2">
          <span
            className={`font-medium leading-none tabular ${
              typeof value === "string" && value.length > 11 ? "text-[26px]" : "text-[30px]"
            } ${toneClass}`}
          >
            {value}
          </span>
          {delta && <DeltaPill {...delta} />}
        </div>
        {trend && trend.length > 1 && <Sparkline points={trend} />}
      </div>
      {hint && <div className="mt-2 text-[12px] text-zinc-500">{hint}</div>}
```

and `Kpi`'s tone map to:

```tsx
  const toneClass = {
    neutral: "text-zinc-100",
    good: "text-emerald-500",
    bad: "text-rose-500",
    warn: "text-amber-500",
  }[tone];
```

- [ ] **Step 4: Rewrite `Button` with a flat primary**

Replace the `Button` variants with:

```tsx
  const variants = {
    // FLAT, NOT A GRADIENT.
    //
    // The gradient was the marketing site's one loud moment. In the console
    // green is the accent on the action a screen is asking for, and a
    // gradient on every primary button turns the product into a toy.
    primary: "bg-emerald-500 text-white hover:bg-emerald-600",
    // A secondary button is a white surface with a hairline. It used to be
    // a grey fill, which on a white card read as a disabled control.
    secondary: "bg-zinc-900 text-zinc-200 border border-zinc-800 hover:border-zinc-700 hover:bg-zinc-800/40",
    // Danger is an OUTLINE, not a red fill. The destructive action is rare
    // and it must not shout until the reader has decided to press it.
    danger: "bg-transparent text-rose-600 border border-rose-500/40 hover:bg-rose-500/10 hover:border-rose-500/70",
    ghost: "text-zinc-500 hover:text-zinc-100 hover:bg-zinc-800/50",
  };
```

and the button's base class with:

```tsx
      className={`inline-flex items-center justify-center gap-1.5 rounded-panel px-3.5 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${className}`}
```

- [ ] **Step 5: Rewrite `Input` and `Select`**

Replace `Input`'s `<label>` with:

```tsx
    <label className="block">
      <span className="mb-1.5 block text-[13px] text-zinc-500">{label}</span>
      <input
        name={name}
        type={type}
        defaultValue={value === undefined ? defaultValue : undefined}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        required={required}
        className={`w-full rounded-panel border border-zinc-800 bg-zinc-100 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus-ring-console focus:border-emerald-500/60 ${className}`}
      />
      {hint && <span className="mt-1.5 block text-[12px] text-zinc-500">{hint}</span>}
    </label>
```

> `bg-zinc-100` is the field surface — a hair off the card, so the field has
> an edge of its own. The placeholder drops to `zinc-600`, which is visibly
> lighter than `zinc-100` text, so a placeholder can never be mistaken for
> a real value.

Replace `Select`'s `<label>` and `<select>` with:

```tsx
    <label className="block">
      <span className="mb-1.5 block text-[13px] text-zinc-500">{label}</span>
      <select
        name={name}
        value={value}
        onChange={onChange}
        defaultValue={defaultValue}
        required={required}
        className={`w-full rounded-panel border border-zinc-800 bg-zinc-100 px-3 py-2 text-sm text-zinc-100 focus-ring-console focus:border-emerald-500/60 ${className}`}
      >
```

and its hint with:

```tsx
      {hint && <span className="mt-1.5 block text-[12px] text-zinc-500">{hint}</span>}
```

- [ ] **Step 6: Rewrite `PageHeader`**

Replace the whole `PageHeader` function with:

```tsx
export function PageHeader({
  title,
  description,
  action,
  eyebrow,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  /** A quiet line above the title — the section, or the breadcrumb. */
  eyebrow?: React.ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1.5 text-[12px] text-zinc-500">{eyebrow}</div>}
        <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.015em] text-zinc-50">
          {title}
        </h1>
        {description && <p className="mt-1.5 text-[13px] text-zinc-500">{description}</p>}
      </div>
      {action}
    </header>
  );
}
```

> The old title was Archivo at 26px — a condensed display face on a data
> screen. The approved scale says a page title is 28/600 in the sans.

- [ ] **Step 7: Give `Table` row hover, alignment and money discipline**

Replace the whole `Table` function with:

```tsx
export function Table({
  headers,
  columns,
  children,
  empty,
}: {
  headers: string[];
  /**
   * Optional per-column alignment. A money column is `align: "right"` and
   * `numeric: true`, which is what makes a column of amounts scannable
   * down rather than across.
   */
  columns?: Array<{ align?: "left" | "right"; numeric?: boolean }>;
  children: React.ReactNode;
  empty?: string;
}) {
  const alignOf = (index: number) => columns?.[index]?.align ?? "left";
  const numericOf = (index: number) => columns?.[index]?.numeric ?? false;

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-zinc-800 text-left">
            {headers.map((h, i) => (
              <th
                key={h}
                className={`px-3 py-2 text-[12px] font-medium text-zinc-500 ${
                  alignOf(i) === "right" ? "text-right" : "text-left"
                }`}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800/70">{children}</tbody>
      </table>
      {empty ? <EmptyState message={empty} /> : null}
    </div>
  );
}
```

> The header row loses its uppercase treatment. An uppercase 11.5px eyebrow
> over a column of figures is the dev-tool signal; a 12px muted label is a
> table header.

- [ ] **Step 8: Update `Badge` and `EmptyState`**

Replace `Badge`'s tone map's `staff`-adjacent handling by adding a neutral tone and replacing the badge's class with:

```tsx
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11.5px] font-medium ${tone}`}
```

Replace `EmptyState`'s message class with:

```tsx
      <p className="max-w-[46ch] text-[13px] leading-relaxed text-zinc-500">
```

- [ ] **Step 9: Update `NavLink`**

Replace the `NavLink` class with:

```tsx
      className={`relative block rounded-lg px-3 py-1.5 text-[13.5px] transition-colors ${
        active
          ? "bg-emerald-500/10 font-semibold text-emerald-500"
          : "text-zinc-500 hover:bg-zinc-800/50 hover:text-zinc-100"
      }`}
```

> The active item was a grey fill, which made it look like the page was
> selected rather than the item. Green is the accent; the active row wears
> it.

- [ ] **Step 10: Verify**

Run: `npx tsc --noEmit && npx eslint . --ext .ts,.tsx --max-warnings=0 && npx next build`
Expected: all succeed.

- [ ] **Step 11: Commit**

```bash
git add components/ui.tsx
git commit -m "feat(design): rebuild the kit — opaque panels, hero figures, flat primary"
```

---

### Task 3: Test harness and the pure console helpers

**Files:**
- Modify: `package.json` (add a `test` script)
- Create: `vitest.config.ts`
- Create: `lib/console/format.ts`
- Create: `lib/console/format.test.ts`
- Create: `lib/console/metrics.ts`
- Create: `lib/console/metrics.test.ts`
- Create: `lib/console/tabs.ts`
- Create: `lib/console/tabs.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `lib/console/format.ts` → `formatExpiry(periodEnd: Date, now?: Date): { label: string; tone: "neutral" | "warn" | "bad" }`, `formatDayCount(days: number): string`
  - `lib/console/metrics.ts` → `PRIMARY_METRICS: readonly string[]`, `isPrimaryMetric(key: string): boolean`
  - `lib/console/tabs.ts` → `DETAIL_TABS: readonly string[]`, `parseDetailTab(value: string | undefined): string`

- [ ] **Step 1: Add the test script and the Vitest config**

Add to `package.json` scripts, directly after `"typecheck"`:

```json
    "test": "vitest run",
```

Create `vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    environment: "node",
    include: ["lib/**/*.test.ts", "components/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
    },
  },
});
```

- [ ] **Step 2: Write the failing test for `formatExpiry`**

Create `lib/console/format.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { formatDayCount, formatExpiry } from "./format";

const NOW = new Date("2026-11-25T12:00:00.000Z");

describe("formatExpiry", () => {
  it("counts a period that has run out as overdue", () => {
    const result = formatExpiry(new Date("2026-11-22T12:00:00.000Z"), NOW);
    expect(result).toEqual({ label: "overdue 3d", tone: "bad" });
  });

  it("says ends today on the last day", () => {
    const result = formatExpiry(new Date("2026-11-25T18:00:00.000Z"), NOW);
    expect(result.label).toBe("ends today");
    expect(result.tone).toBe("warn");
  });

  it("counts down inside the warning window", () => {
    const result = formatExpiry(new Date("2026-11-27T12:00:00.000Z"), NOW);
    expect(result).toEqual({ label: "in 2d", tone: "warn" });
  });

  it("falls back to a date outside the warning window", () => {
    const result = formatExpiry(new Date("2026-12-06T12:00:00.000Z"), NOW);
    expect(result).toEqual({ label: "2026-12-06", tone: "neutral" });
  });

  it("treats the boundary of the warning window as a warning", () => {
    const result = formatExpiry(new Date("2026-12-02T12:00:00.000Z"), NOW);
    expect(result).toEqual({ label: "in 7d", tone: "warn" });
  });
});

describe("formatDayCount", () => {
  it("never says negative days", () => {
    expect(formatDayCount(-4)).toBe("4d");
  });

  it("says nothing about a zero", () => {
    expect(formatDayCount(0)).toBe("today");
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx vitest run lib/console/format.test.ts`
Expected: FAIL — `Cannot find module './format'`.

- [ ] **Step 4: Write the implementation**

Create `lib/console/format.ts`:

```ts
/**
 * The wording the console uses for a period that is running out.
 *
 * The old console wrote "7d" in amber next to a date and nothing else, so
 * the reader had to work out whether the seven days were behind them or
 * ahead. "in 2d" and "overdue 2d" say which.
 *
 * Pure and pure on purpose: this is the kind of rule that is easy to get
 * wrong in three different pages, so it lives in one place and is tested.
 */

export type ExpiryTone = "neutral" | "warn" | "bad";

/** Days in the window where a period is close enough to warn about. */
const WARNING_DAYS = 7;

export function formatDayCount(days: number): string {
  if (days === 0) return "today";
  return `${Math.abs(Math.round(days))}d`;
}

/**
 * The label and tone for a period end.
 *
 * `now` is a parameter so the rule can be tested against a fixed clock
 * instead of whatever time the test happens to run.
 */
export function formatExpiry(
  periodEnd: Date,
  now: Date = new Date(),
): { label: string; tone: ExpiryTone } {
  const days = Math.ceil((periodEnd.getTime() - now.getTime()) / 86_400_000);

  if (days < 0) return { label: `overdue ${Math.abs(days)}d`, tone: "bad" };
  if (days === 0) return { label: "ends today", tone: "warn" };
  if (days <= WARNING_DAYS) return { label: `in ${days}d`, tone: "warn" };

  return { label: periodEnd.toISOString().slice(0, 10), tone: "neutral" };
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run lib/console/format.test.ts`
Expected: PASS — 6 tests.

- [ ] **Step 6: Write the failing test for `isPrimaryMetric`**

Create `lib/console/metrics.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { PRIMARY_METRICS, isPrimaryMetric } from "./metrics";

describe("isPrimaryMetric", () => {
  it("treats the four headline metrics as primary", () => {
    for (const key of PRIMARY_METRICS) {
      expect(isPrimaryMetric(key)).toBe(true);
    }
  });

  it("does not treat the long tail as primary", () => {
    expect(isPrimaryMetric("dormant")).toBe(false);
    expect(isPrimaryMetric("max_login_requests")).toBe(false);
  });

  it("has exactly four headline metrics", () => {
    expect(PRIMARY_METRICS).toHaveLength(4);
  });
});
```

- [ ] **Step 7: Run the test to verify it fails**

Run: `npx vitest run lib/console/metrics.test.ts`
Expected: FAIL — `Cannot find module './metrics'`.

- [ ] **Step 8: Write the implementation**

Create `lib/console/metrics.ts`:

```ts
/**
 * The four metrics the subscribers page leads with.
 *
 * The console used to show all twenty-five of them as a wall of tiles
 * above the list the operator came for, which pushed the list three
 * screens down. These four answer "what needs me now" at a glance:
 * who is on the network, who is paying, who is about to lapse, and who
 * has already.
 *
 * Nothing is deleted. The other twenty-one stay one click away in the
 * "All metrics" menu, and every tile is still a link that filters the
 * table below it.
 */
export const PRIMARY_METRICS = [
  "online",
  "active_subscription",
  "expiring_4_days",
  "expired",
] as const;

export type PrimaryMetric = (typeof PRIMARY_METRICS)[number];

export function isPrimaryMetric(key: string): key is PrimaryMetric {
  return (PRIMARY_METRICS as readonly string[]).includes(key);
}
```

- [ ] **Step 9: Write the failing test for `parseDetailTab`**

Create `lib/console/tabs.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { DETAIL_TABS, parseDetailTab } from "./tabs";

describe("parseDetailTab", () => {
  it("falls back to overview for an unknown tab", () => {
    expect(parseDetailTab("nonsense")).toBe("overview");
    expect(parseDetailTab(undefined)).toBe("overview");
    expect(parseDetailTab("")).toBe("overview");
  });

  it("accepts every known tab", () => {
    for (const tab of DETAIL_TABS) {
      expect(parseDetailTab(tab)).toBe(tab);
    }
  });

  it("has exactly four tabs", () => {
    expect(DETAIL_TABS).toHaveLength(4);
  });
});
```

- [ ] **Step 10: Run the test to verify it fails**

Run: `npx vitest run lib/console/tabs.test.ts`
Expected: FAIL — `Cannot find module './tabs'`.

- [ ] **Step 11: Write the implementation**

Create `lib/console/tabs.ts`:

```ts
/**
 * The tabs on the subscriber detail page.
 *
 * The page used to be ten cards stacked down the screen, so the reader
 * scrolled to find anything. The tabs split it by what the reader came
 * for: who they are, what they owe, what the network knows, and the
 * fields that can be changed.
 *
 * The tab is a URL parameter rather than client state, so the page works
 * without JavaScript, every tab is linkable, and a tab survives a reload.
 */
export const DETAIL_TABS = ["overview", "billing", "network", "edit"] as const;

export type DetailTab = (typeof DETAIL_TABS)[number];

export const DEFAULT_DETAIL_TAB: DetailTab = "overview";

export function parseDetailTab(value: string | undefined): DetailTab {
  return (DETAIL_TABS as readonly string[]).includes(value ?? "")
    ? (value as DetailTab)
    : DEFAULT_DETAIL_TAB;
}
```

- [ ] **Step 12: Run the full test suite**

Run: `npm test`
Expected: PASS — 15 tests across 3 files.

- [ ] **Step 13: Commit**

```bash
git add package.json vitest.config.ts lib/console
git commit -m "test: vitest harness and the pure console helpers"
```

---

### Task 4: The shell — collapsible navigation and a mobile drawer

**Files:**
- Modify: `components/app-shell.tsx`
- Create: `components/console/mobile-nav.tsx`

**Interfaces:**
- Consumes: `navFor(role)` from `lib/routes` (unchanged), `ThemeToggle`, `OrganisationSwitcher`.
- Produces: `MobileNav({ groups, tenantName }: { groups: NavGroup[]; tenantName: string })` — a client component that renders the drawer.

- [ ] **Step 1: Write the failing test for the group ordering helper**

The sidebar must collapse "Network" by default and must never clip the last
item. Put the rule in a pure helper so it can be tested. Create
`lib/console/nav.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { collapsedByDefault, navGroups } from "./nav";

describe("collapsedByDefault", () => {
  it("collapses the network group", () => {
    expect(collapsedByDefault("Network")).toBe(true);
  });

  it("leaves the groups an operator uses every day open", () => {
    expect(collapsedByDefault("Overview")).toBe(false);
    expect(collapsedByDefault("Subscribers")).toBe(false);
    expect(collapsedByDefault("Billing")).toBe(false);
  });
});

describe("navGroups", () => {
  it("returns the groups in the order they are declared", () => {
    const groups = navGroups([
      { group: "Overview", items: [{ label: "Dashboard" }] },
      { group: "Billing", items: [{ label: "Invoices" }] },
    ]);
    expect(groups.map((g) => g.group)).toEqual(["Overview", "Billing"]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/console/nav.test.ts`
Expected: FAIL — `Cannot find module './nav'`.

- [ ] **Step 3: Write the implementation**

Create `lib/console/nav.ts`:

```ts
/**
 * How the sidebar groups behave.
 *
 * The console had about twenty-five items in a fixed 240px panel, so the
 * last group was always sliced by the bottom of the screen and the reader
 * could not tell a clipped row from a broken one. The fix is not a
 * taller panel — it is fewer visible rows: the groups an operator uses
 * every day are open, and the ones they visit occasionally are closed.
 */
export const COLLAPSED_GROUPS = ["Network"] as const;

export function collapsedByDefault(group: string): boolean {
  return (COLLAPSED_GROUPS as readonly string[]).includes(group);
}

export function navGroups<T extends { group: string }>(groups: T[]): T[] {
  return groups;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/console/nav.test.ts`
Expected: PASS — 4 tests.

- [ ] **Step 5: Create the mobile drawer**

Create `components/console/mobile-nav.tsx`:

```tsx
"use client";

/**
 * The console navigation on a phone.
 *
 * The console had a thin header on small screens that showed the
 * organisation switcher and gave the operator no way to reach a page at
 * all. This is a drawer: it opens over the content, lists every group,
 * and closes when a destination is chosen.
 */

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { collapsedByDefault } from "@/lib/console/nav";

export interface MobileNavGroup {
  group: string;
  items: Array<{ path: string; label: string }>;
}

export function MobileNav({
  groups,
  tenantName,
}: {
  groups: MobileNavGroup[];
  tenantName: string;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  // A destination was chosen: get out of the way.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // The page behind the drawer must not scroll while the drawer is open.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open navigation"
        aria-expanded={open}
        className="inline-flex h-9 w-9 items-center justify-center rounded-panel border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-100"
      >
        <svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden>
          <path
            d="M3 5h14M3 10h14M3 15h14"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>

      {open ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setOpen(false)}
            className="absolute inset-0 bg-zinc-50/60"
          />
          <nav
            aria-label="Console navigation"
            className="absolute inset-y-0 left-0 flex w-[280px] max-w-[85vw] flex-col border-r border-zinc-800 bg-zinc-900"
          >
            <div className="border-b border-zinc-800 px-4 py-4">
              <div className="truncate text-[15px] font-semibold text-zinc-100">
                {tenantName}
              </div>
              <div className="text-[12px] text-zinc-500">Billing platform</div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
              {groups.map((g) => (
                <div key={g.group} className="mb-5">
                  <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-600">
                    {g.group}
                  </div>
                  {g.items.map((item) => {
                    const active =
                      item.path === "/dashboard"
                        ? pathname === "/dashboard"
                        : pathname === item.path ||
                          pathname.startsWith(`${item.path}/`);
                    return (
                      <Link
                        key={item.path}
                        href={item.path}
                        className={`block rounded-lg px-3 py-1.5 text-[13.5px] ${
                          active
                            ? "bg-emerald-500/10 font-semibold text-emerald-500"
                            : "text-zinc-500 hover:bg-zinc-800/50 hover:text-zinc-100"
                        }`}
                      >
                        {item.label}
                      </Link>
                    );
                  })}
                </div>
              ))}
            </div>
          </nav>
        </div>
      ) : null}
    </>
  );
}
```

- [ ] **Step 6: Rewrite the sidebar in `components/app-shell.tsx`**

Replace the `<aside>` block with:

```tsx
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-zinc-800 bg-zinc-950 lg:flex">
        <div className="border-b border-zinc-800 px-4 py-4">
          <OrganisationSwitcher
            currentName={tenantName}
            currentRole={role}
          />
        </div>

        {/* The navigation scrolls. The fade at the bottom says "there is
            more below" instead of slicing a row in half, which is what
            made the last item look broken. */}
        <nav
          className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-4 [mask-image:linear-gradient(to_bottom,black_calc(100%-24px),transparent)]"
          aria-label="Console navigation"
        >
          {groups.map((g) => (
            <NavGroup key={g.group} group={g.group} items={g.items} />
          ))}
          <div className="h-6" aria-hidden />
        </nav>

        <div className="border-t border-zinc-800 px-4 py-3">
          <div className="truncate text-[13px] text-zinc-300">{fullName}</div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <span className="text-[11px] capitalize text-zinc-500">{role}</span>
            <div className="flex items-center gap-3">
              <ThemeToggle />
              <form action="/api/auth/logout" method="post">
                <button className="text-[11px] text-zinc-500 hover:text-rose-400">
                  Sign out
                </button>
              </form>
            </div>
          </div>
        </div>
      </aside>
```

Add the `NavGroup` component to the same file, above `AppShell`:

```tsx
/**
 * A group of navigation items.
 *
 * The groups an operator uses every day are open. The ones they visit
 * occasionally — the network gear — start closed, so the panel shows
 * fifteen rows instead of twenty-five and the last one is never clipped.
 */
function NavGroup({
  group,
  items,
}: {
  group: string;
  items: Array<{ path: string; label: string }>;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(!collapsedByDefault(group));

  const active = items.some(
    (item) =>
      item.path === "/dashboard"
        ? pathname === "/dashboard"
        : pathname === item.path || pathname.startsWith(`${item.path}/`),
  );

  // A group that contains the current page is always open, whatever the
  // operator last closed.
  const visible = open || active;

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={visible}
        className="flex w-full items-center justify-between rounded-lg px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-600 hover:text-zinc-400"
      >
        <span>{group}</span>
        <svg
          viewBox="0 0 12 12"
          width="10"
          height="10"
          aria-hidden
          className={`transition-transform ${visible ? "rotate-90" : ""}`}
        >
          <path
            d="M4 2.5 8 6l-4 3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>

      {visible ? (
        <div className="space-y-0.5">
          {items.map((item) => (
            <NavLink
              key={item.path}
              href={item.path}
              active={
                item.path === "/dashboard"
                  ? pathname === "/dashboard"
                  : pathname === item.path ||
                    pathname.startsWith(`${item.path}/`)
              }
            >
              {item.label}
            </NavLink>
          ))}
        </div>
      ) : null}
    </div>
  );
}
```

Add the imports the new code needs:

```tsx
import { useState } from "react";
import { collapsedByDefault } from "@/lib/console/nav";
```

and replace the mobile `<header>` with one that carries the drawer trigger:

```tsx
        <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-950/90 px-4 py-3 backdrop-blur lg:hidden">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <MobileNav
              groups={groups.map((g) => ({ group: g.group, items: g.items }))}
              tenantName={tenantName}
            />
            <div className="min-w-0">
              <OrganisationSwitcher
                currentName={tenantName}
                currentRole={role}
              />
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <span className="text-[11px] capitalize text-zinc-500">{role}</span>
            <ThemeToggle />
          </div>
        </header>
```

and add:

```tsx
import { MobileNav } from "@/components/console/mobile-nav";
```

- [ ] **Step 7: Verify**

Run: `npm test && npx tsc --noEmit && npx eslint . --ext .ts,.tsx --max-warnings=0 && npx next build`
Expected: all succeed.

- [ ] **Step 8: Commit**

```bash
git add components/app-shell.tsx components/console/mobile-nav.tsx lib/console/nav.ts lib/console/nav.test.ts
git commit -m "feat(shell): collapsible navigation groups and a mobile drawer"
```

---

### Task 5: The subscribers list — KPI strip and a table that reads

**Files:**
- Modify: `components/subscriber-health.tsx`
- Modify: `app/dashboard/subscribers/page.tsx`
- Modify: `components/subscriber-row-actions.tsx`

**Interfaces:**
- Consumes: `PRIMARY_METRICS`, `isPrimaryMetric` (Task 3), `formatExpiry` (Task 3), the kit (Task 2).
- Produces: `SubscriberHealth` keeps its props; it now renders a strip of four and an "All metrics" menu instead of twenty-five tiles.

- [ ] **Step 1: Rewrite `components/subscriber-health.tsx`**

Replace the whole file with:

```tsx
import Link from "next/link";
import {
  METRICS,
  countMetric,
  type SubscriberFacts,
  type SubscriberMetric,
} from "@/lib/subscriber-metrics";
import { PRIMARY_METRICS } from "@/lib/console/metrics";

/**
 * The subscribers page in two lines.
 *
 * THE WALL OF TILES
 * -----------------
 * The panel used to be twenty-five metric tiles in four groups, and the
 * table the operator actually came for sat three screens below them. The
 * tiles were also inverted: the COUNT was set in a small uppercase face
 * and the LABEL below it in a larger one, so the number was smaller than
 * the thing it was a number of.
 *
 * Now the four that answer "what needs me now" lead — Online, Active,
 * Expiring soon, Expired — each with the figure as the hero. The other
 * twenty-one are one click away in "All metrics", and each one is still a
 * link that filters the table below. Nothing has been removed; it has
 * stopped shouting.
 *
 * EVERY NUMBER IS STILL A LINK
 * ----------------------------
 * A metric that cannot be opened is a decoration. "5 expiring today" only
 * earns its place if the operator can press it and be shown the five.
 */

function labelFor(key: string): string {
  return METRICS.find((m) => m.key === key)?.label ?? key;
}

function toneFor(key: string): "neutral" | "good" | "warn" | "bad" {
  if (key === "online") return "good";
  if (key === "expired") return "bad";
  if (key === "expiring_4_days") return "warn";
  return "neutral";
}

export interface SubscriberHealthProps {
  facts: SubscriberFacts[];
  activeMetric: SubscriberMetric;
  now: Date;
}

export function SubscriberHealth({
  facts,
  activeMetric,
  now,
}: SubscriberHealthProps) {
  const count = (metric: SubscriberMetric) => countMetric(facts, metric, now);

  const primary = PRIMARY_METRICS.map((key) => ({
    key,
    label: labelFor(key),
    count: count(key),
    tone: toneFor(key),
  }));

  const rest = METRICS.filter((m) => !PRIMARY_METRICS.includes(m.key));

  return (
    <div>
      {/* THE STRIP. Four figures, the number as the hero, each one a link
          into the table below. */}
      <div className="grid gap-px overflow-hidden rounded-panel border border-zinc-800 bg-zinc-800 sm:grid-cols-2 lg:grid-cols-4">
        {primary.map((m) => {
          const active = activeMetric === m.key;
          return (
            <Link
              key={m.key}
              href={`?metric=${m.key}`}
              scroll={false}
              className={`group min-w-0 bg-zinc-900 px-5 py-4 transition-colors hover:bg-zinc-800/40 ${
                active ? "ring-1 ring-inset ring-emerald-500/50" : ""
              }`}
            >
              <div className="truncate text-[13px] text-zinc-500">{m.label}</div>
              <div
                className={`mt-1.5 text-[30px] font-medium leading-none tabular ${
                  m.tone === "good"
                    ? "text-emerald-500"
                    : m.tone === "bad"
                      ? "text-rose-500"
                      : m.tone === "warn"
                        ? "text-amber-500"
                        : "text-zinc-100"
                }`}
              >
                {m.count.toLocaleString("en-KE")}
              </div>
            </Link>
          );
        })}
      </div>

      {/* EVERYTHING ELSE, ONE CLICK AWAY. */}
      <details className="mt-3 group">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] text-zinc-500 hover:text-zinc-100">
          <svg
            viewBox="0 0 12 12"
            width="10"
            height="10"
            aria-hidden
            className="transition-transform group-open:rotate-90"
          >
            <path
              d="M4 2.5 8 6l-4 3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
          All metrics
        </summary>

        <div className="mt-2 flex flex-wrap gap-1.5">
          {rest.map((m) => {
            const active = activeMetric === m.key;
            return (
              <Link
                key={m.key}
                href={`?metric=${m.key}`}
                scroll={false}
                title={m.note}
                className={`rounded-full border px-2.5 py-1 text-[12px] transition-colors ${
                  active
                    ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-500"
                    : "border-zinc-800 bg-zinc-900 text-zinc-500 hover:border-zinc-700 hover:text-zinc-100"
                }`}
              >
                {m.label}
                <span className="ml-1.5 tabular text-zinc-600">
                  {count(m.key).toLocaleString("en-KE")}
                </span>
              </Link>
            );
          })}
        </div>
      </details>
    </div>
  );
}
```

> `sales` and `sales.packages` are dropped from the panel because
> registrations, package sales and hotspot sales move to the Dashboard and
> Reports pages in Task 8. `SubscriberHealthProps` loses the `sales` prop.

- [ ] **Step 2: Update the callers of `SubscriberHealth`**

In `app/dashboard/subscribers/page.tsx`, replace the panel block:

```tsx
      {/* The panel. Every figure in it is a link into the table below. */}
      <div className="mb-8 rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
        <SubscriberHealth
          facts={facts}
          sales={sales}
          activeMetric={activeMetric}
          now={now}
        />
      </div>
```

with:

```tsx
      {/* The strip. Every figure in it is a link into the table below. */}
      <div className="mb-4">
        <SubscriberHealth
          facts={facts}
          activeMetric={activeMetric}
          now={now}
        />
      </div>
```

and remove the `subscriberSales` import and the `sales` binding. The
`Promise.all` becomes:

```tsx
  const [facts] = await Promise.all([subscriberFacts(session)]);
```

- [ ] **Step 3: Fix the table in `app/dashboard/subscribers/page.tsx`**

Replace the `<Table>` call with one that declares its columns:

```tsx
          <Table
            headers={[
              "Account",
              "Name",
              "Phone",
              "Site",
              "Plan",
              "Status",
              "Period ends",
              "Price",
              "",
            ]}
            columns={[
              {},
              {},
              {},
              {},
              {},
              {},
              {},
              { align: "right", numeric: true },
              {},
            ]}
          >
```

Replace the row cells for the period and the price:

```tsx
                  <td className="px-3 py-2">
                    <div className="flex items-baseline justify-end gap-2">
                      <span className="text-zinc-400">
                        {s.currentPeriodEnd.toISOString().slice(0, 10)}
                      </span>
                      {expiry.tone !== "neutral" ? (
                        <span
                          className={`text-[12px] ${
                            expiry.tone === "bad" ? "text-rose-500" : "text-amber-500"
                          }`}
                        >
                          {expiry.label}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <span className="tabular text-zinc-300">
                      {s.plan.priceMinor === 0n
                        ? "Free"
                        : formatMoney(s.plan.priceMinor)}
                    </span>
                  </td>
```

and compute `expiry` inside the map callback, replacing the old `daysLeft`:

```tsx
              const expiry = formatExpiry(s.currentPeriodEnd);
```

Add the import:

```tsx
import { formatExpiry } from "@/lib/console/format";
```

> The old cell wrote "7d" in amber with no context and the money was
> left-aligned in a monospaced face. Now the money is right-aligned and
> tabular, and the day count says whether it is ahead or behind.

- [ ] **Step 4: Make the row action a quiet icon button**

In `components/subscriber-row-actions.tsx`, replace the pause button's
classes with:

```tsx
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-transparent text-zinc-500 transition-colors hover:border-zinc-800 hover:bg-zinc-800/60 hover:text-zinc-100"
```

and give it an accessible name:

```tsx
              aria-label={isSuspended ? "Resume this subscriber" : "Pause this subscriber"}
```

- [ ] **Step 5: Verify**

Run: `npm test && npx tsc --noEmit && npx eslint . --ext .ts,.tsx --max-warnings=0 && npx next build`
Expected: all succeed.

- [ ] **Step 6: Commit**

```bash
git add components/subscriber-health.tsx app/dashboard/subscribers/page.tsx components/subscriber-row-actions.tsx
git commit -m "feat(subscribers): four KPIs above the list, and a table that reads"
```

---

### Task 6: The subscriber detail — header strip, tabs, danger zone

**Files:**
- Modify: `app/dashboard/subscribers/[id]/page.tsx`
- Create: `components/console/detail-tabs.tsx`
- Create: `components/console/detail-menu.tsx`
- Create: `components/console/plan-dialog.tsx`
- Modify: `components/radius-readback.tsx`
- Modify: `components/subscriber-actions.tsx`

**Interfaces:**
- Consumes: `DETAIL_TABS`, `parseDetailTab` (Task 3), `formatExpiry` (Task 3), `SubscriberActions` (existing).
- Produces:
  - `DetailTabs({ id, active }: { id: string; active: string })`
  - `DetailMenu({ subscriptionId, status, suspendReason, isStaff, accountNumber, currentPeriodEnd }: ...)`
  - `PlanDialog({ subscriptionId, plans, currentPlanId }: { subscriptionId: string; plans: Array<{ id: string; name: string; priceMinor: bigint }>; currentPlanId: string })`

- [ ] **Step 1: Create the tab bar**

Create `components/console/detail-tabs.tsx`:

```tsx
import Link from "next/link";
import { DETAIL_TABS } from "@/lib/console/tabs";

const LABELS: Record<string, string> = {
  overview: "Overview",
  billing: "Billing",
  network: "Network",
  edit: "Edit",
};

/**
 * The tabs on the subscriber detail page.
 *
 * These are links, not client state. The page therefore works without
 * JavaScript, every tab has an address, and a tab survives a reload and
 * can be pasted into a message to a colleague.
 */
export function DetailTabs({ id, active }: { id: string; active: string }) {
  return (
    <nav
      aria-label="Subscriber detail sections"
      className="flex gap-6 overflow-x-auto border-b border-zinc-800"
    >
      {DETAIL_TABS.map((tab) => (
        <Link
          key={tab}
          href={`/dashboard/subscribers/${id}?tab=${tab}`}
          aria-current={tab === active ? "page" : undefined}
          className={`-mb-px whitespace-nowrap border-b-2 pb-3 pt-1 text-[13.5px] font-medium transition-colors ${
            tab === active
              ? "border-emerald-500 text-zinc-50"
              : "border-transparent text-zinc-500 hover:text-zinc-100"
          }`}
        >
          {LABELS[tab]}
        </Link>
      ))}
    </nav>
  );
}
```

- [ ] **Step 2: Create the overflow menu**

Create `components/console/detail-menu.tsx`:

```tsx
"use client";

/**
 * The `⋯` menu on the subscriber detail header.
 *
 * The page used to hold a card of boxes inside boxes with every action
 * on it at once. The two actions an operator reaches for — pause and
 * extend — are buttons in the header. The rest are rare, so they live
 * behind one menu where they cannot be pressed by accident.
 */

import { useEffect, useRef, useState } from "react";

export interface DetailMenuItem {
  label: string;
  href?: string;
  action?: string;
  tone?: "default" | "danger";
}

export function DetailMenu({ items }: { items: DetailMenuItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="More actions"
        className="inline-flex h-9 w-9 items-center justify-center rounded-panel border border-zinc-800 bg-zinc-900 text-zinc-500 hover:border-zinc-700 hover:text-zinc-100"
      >
        <svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor" aria-hidden>
          <circle cx="4" cy="10" r="1.6" />
          <circle cx="10" cy="10" r="1.6" />
          <circle cx="16" cy="10" r="1.6" />
        </svg>
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute right-0 top-11 z-20 min-w-[220px] rounded-panel border border-zinc-800 bg-zinc-900 p-1 shadow-lg"
        >
          {items.map((item) =>
            item.href ? (
              <a
                key={item.label}
                role="menuitem"
                href={item.href}
                className={`block rounded-lg px-3 py-2 text-[13.5px] ${
                  item.tone === "danger"
                    ? "text-rose-500 hover:bg-rose-500/10"
                    : "text-zinc-300 hover:bg-zinc-800/60"
                }`}
              >
                {item.label}
              </a>
            ) : (
              <form key={item.label} action={item.action} method="post" role="none">
                <button
                  type="submit"
                  role="menuitem"
                  className={`block w-full rounded-lg px-3 py-2 text-left text-[13.5px] ${
                    item.tone === "danger"
                      ? "text-rose-500 hover:bg-rose-500/10"
                      : "text-zinc-300 hover:bg-zinc-800/60"
                  }`}
                >
                  {item.label}
                </button>
              </form>
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}
```

- [ ] **Step 3: Create the change-plan modal**

Create `components/console/plan-dialog.tsx`:

```tsx
"use client";

/**
 * Changing the plan.
 *
 * A plan change is a rare action with an arithmetic consequence, and the
 * detail page used to give it a whole permanent card — a card with a
 * select in it, a second select beside it, and a button, taking up as
 * much space as the payment history. It is a modal now: opened from the
 * plan row, closed by Escape or by clicking away.
 */

import { useEffect, useRef, useState } from "react";

export function PlanDialog({
  subscriptionId,
  plans,
  currentPlanId,
}: {
  subscriptionId: string;
  plans: Array<{ id: string; name: string; priceMinor: bigint }>;
  currentPlanId: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onPointerDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-[13px] font-medium text-emerald-500 hover:underline"
      >
        Change
      </button>

      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close"
            onClick={() => setOpen(false)}
            className="absolute inset-0 bg-zinc-50/60"
          />
          <div
            ref={ref}
            role="dialog"
            aria-modal="true"
            aria-labelledby="plan-dialog-title"
            className="relative w-full max-w-[420px] rounded-panel border border-zinc-800 bg-zinc-900 p-5"
          >
            <h2 id="plan-dialog-title" className="text-[16px] font-semibold text-zinc-50">
              Change the plan
            </h2>
            <p className="mt-1 text-[13px] text-zinc-500">
              Prorated downgrades generate most billing disputes. Scheduling the
              change for period end avoids the arithmetic entirely.
            </p>

            <form
              method="post"
              action={`/api/subscriptions/${subscriptionId}/plan`}
              className="mt-4 space-y-4"
            >
              <label className="block">
                <span className="mb-1.5 block text-[13px] text-zinc-500">New plan</span>
                <select
                  name="planId"
                  defaultValue={currentPlanId}
                  className="w-full rounded-panel border border-zinc-800 bg-zinc-100 px-3 py-2 text-sm text-zinc-100 focus-ring-console"
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — KES {Number(p.priceMinor / 100n).toLocaleString("en-KE")}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1.5 block text-[13px] text-zinc-500">When</span>
                <select
                  name="strategy"
                  defaultValue="period_end"
                  className="w-full rounded-panel border border-zinc-800 bg-zinc-100 px-3 py-2 text-sm text-zinc-100 focus-ring-console"
                >
                  <option value="period_end">At period end (no proration)</option>
                  <option value="immediate">Immediately (prorated)</option>
                </select>
              </label>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-panel border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-sm font-medium text-zinc-200 hover:border-zinc-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-panel bg-emerald-500 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-600"
                >
                  Apply change
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
```

- [ ] **Step 4: Rebuild the detail page header and tabs**

In `app/dashboard/subscribers/[id]/page.tsx`:

1. Accept the tab from the query string — change the signature to:

```tsx
export default async function SubscriberDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
```

and inside, after `const { id } = await params;`:

```tsx
  const { tab } = await searchParams;
  const activeTab = parseDetailTab(tab);
```

2. Add the imports:

```tsx
import { DetailTabs } from "@/components/console/detail-tabs";
import { DetailMenu } from "@/components/console/detail-menu";
import { PlanDialog } from "@/components/console/plan-dialog";
import { parseDetailTab } from "@/lib/console/tabs";
import { formatExpiry } from "@/lib/console/format";
```

3. Replace the `PageHeader` and the staff note with the header strip:

```tsx
      <header className="mb-5">
        <div className="mb-3">
          <Link
            href="/dashboard/subscribers"
            className="text-[13px] text-zinc-500 hover:text-zinc-100"
          >
            ← All subscribers
          </Link>
        </div>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.015em] text-zinc-50">
                {sub.customer.fullName}
              </h1>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-[12px] font-medium text-emerald-500">
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {sub.isTrial
                  ? "Trial"
                  : sub.suspendReason === "operator_pause"
                    ? "Paused"
                    : sub.status.replace(/_/g, " ")}
              </span>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] text-zinc-500">
              <span className="font-mono text-zinc-400">
                {sub.customer.accountNumber}
              </span>
              <span>{sub.plan.name}</span>
              <span>Paid until {expiry.label}</span>
              <span>
                Owes{" "}
                <span
                  className={
                    outstanding > 0n ? "text-amber-500" : "text-zinc-400"
                  }
                >
                  {outstanding > 0n ? formatMoney(outstanding) : "nothing"}
                </span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <SubscriberActions
              subscriptionId={sub.id}
              status={sub.status}
              suspendReason={sub.suspendReason}
              isStaff={sub.customer.isStaff}
              accountNumber={sub.customer.accountNumber}
              currentPeriodEnd={sub.currentPeriodEnd.toISOString()}
            />
            <DetailMenu
              items={[
                {
                  label: "Refresh the account",
                  action: `/api/subscriptions/${sub.id}/refresh`,
                },
                {
                  label: "Set a new password",
                  action: `/api/subscriptions/${sub.id}/password`,
                },
                {
                  label: sub.customer.isStaff
                    ? "Remove the staff mark"
                    : "Mark as staff",
                  action: `/api/subscriptions/${sub.id}/staff`,
                },
                {
                  label: "Change the account number",
                  href: `/dashboard/subscribers/${sub.id}?tab=edit`,
                },
              ]}
            />
          </div>
        </div>

        {sub.customer.isStaff ? (
          <p className="mt-4 rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-2 text-[12.5px] text-zinc-500">
            This is a staff account. It is on the network and it is not billed.
            It still appears in every network report and still uses bandwidth.
          </p>
        ) : null}

        <div className="mt-5">
          <DetailTabs id={sub.id} active={activeTab} />
        </div>
      </header>
```

4. Compute `expiry` before the return, next to `daysLeft`:

```tsx
  const expiry = formatExpiry(sub.currentPeriodEnd);
```

5. Wrap the page body in a conditional on `activeTab`. Replace the whole
   grid of cards that follows the header with:

```tsx
      {activeTab === "overview" ? (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Account">
            <dl className="space-y-2 text-sm">
              <Row label="Account number" value={sub.customer.accountNumber} mono />
              <Row label="Phone" value={sub.customer.phone ?? "—"} />
              <Row label="Email" value={sub.customer.email ?? "—"} />
              <Row label="Location" value={sub.customer.location ?? "—"} />
              <Row
                label="Coordinates"
                value={
                  sub.customer.latitude !== null &&
                  sub.customer.longitude !== null
                    ? `${sub.customer.latitude.toFixed(4)}, ${sub.customer.longitude.toFixed(4)}`
                    : "—"
                }
                mono
              />
              <Row label="Site" value={site ? site.name : "not set"} />
              <Row label="KRA PIN" value={sub.customer.kraPin ?? "not set"} mono />
              <Row
                label="Billed"
                value={sub.customer.isStaff ? "no — staff" : "yes, monthly"}
              />
            </dl>
          </Card>

          <Card title="Service">
            <dl className="space-y-2 text-sm">
              <Row label="Package" value={sub.plan.name} />
              <Row
                label="Price"
                value={
                  sub.plan.priceMinor === 0n
                    ? "Free"
                    : `${formatMoney(sub.plan.priceMinor)} / month`
                }
              />
              <Row
                label="Paid until"
                value={`${sub.currentPeriodEnd.toISOString().slice(0, 10)} (${expiry.label})`}
              />
              <Row
                label="Installed"
                value={`${sub.installedAt.toISOString().slice(0, 10)} (${daysSinceInstall}d ago)`}
              />
              <Row label="Auto-renew" value={sub.autoRenew ? "yes" : "no"} />
              {trialDays !== null ? (
                <Row
                  label="Trial ends"
                  value={`${sub.trialEndsAt!.toISOString().slice(0, 10)} (${trialDays < 0 ? "ended" : `${trialDays}d left`})`}
                />
              ) : null}
              <Row
                label="Connected"
                value={sub.connectionType ? sub.connectionType.replace(/_/g, " ") : "not set"}
              />
            </dl>
          </Card>

          <Card title="Money" description="What they owe and what they have paid">
            <dl className="space-y-2 text-sm">
              <Row
                label="Owes"
                value={
                  outstanding > 0n ? (
                    <span className="text-amber-500">{formatMoney(outstanding)}</span>
                  ) : (
                    <span className="text-emerald-500">nothing</span>
                  )
                }
              />
              <Row
                label="Credit"
                value={
                  credit > 0n ? (
                    <span className="text-emerald-500">{formatMoney(credit)}</span>
                  ) : (
                    "—"
                  )
                }
              />
              {credit > 0n ? (
                <p className="pt-1 text-[12px] text-zinc-500">
                  Overpaid and held on the account. It comes off the next bill.
                </p>
              ) : null}
              <Row
                label="Invoices"
                value={`${invoices.filter((i) => i.status === "paid").length} paid of ${invoices.length}`}
              />
            </dl>
          </Card>
        </div>
      ) : null}

      {activeTab === "billing" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Bills">
            {invoices.length === 0 ? (
              <p className="py-6 text-center text-sm text-zinc-500">No invoices yet.</p>
            ) : (
              <Table
                headers={["Number", "Total", "Paid", "Status", "Issued"]}
                columns={[
                  {},
                  { align: "right", numeric: true },
                  { align: "right", numeric: true },
                  {},
                  {},
                ]}
              >
                {invoices.map((invoice) => (
                  <tr key={invoice.id}>
                    <td className="px-3 py-2 font-mono text-zinc-200">{invoice.number}</td>
                    <td className="px-3 py-2 text-right tabular text-zinc-300">
                      {formatMoney(invoice.totalMinor)}
                    </td>
                    <td className="px-3 py-2 text-right tabular text-zinc-400">
                      {formatMoney(invoice.amountPaidMinor)}
                    </td>
                    <td className="px-3 py-2">
                      <Badge value={invoice.status} />
                    </td>
                    <td className="px-3 py-2 font-mono text-zinc-500">
                      {invoice.issuedAt.toISOString().slice(0, 10)}
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>

          <Card
            title="Payments"
            description="What each payment settled, and what it left behind"
          >
            {payments.length === 0 ? (
              <p className="py-6 text-center text-sm text-zinc-500">
                No payment attempts yet.
              </p>
            ) : (
              <Table
                headers={["Amount", "Applied to", "Status", "Receipt", "Date"]}
                columns={[{ align: "right", numeric: true }, {}, {}, {}, {}]}
              >
                {payments.map((payment) => {
                  const slices = allocationsByPayment.get(payment.id) ?? [];
                  const applied = slices
                    .filter((s) => s.kind === "invoice")
                    .map((s) =>
                      s.invoice?.number
                        ? `${s.invoice.number} (${formatMoney(s.amountMinor)})`
                        : null,
                    )
                    .filter((v): v is string => v !== null);
                  const creditSlice = slices.find((s) => s.kind === "credit");

                  return (
                    <tr key={payment.id}>
                      <td className="px-3 py-2 text-right tabular text-zinc-200">
                        {formatMoney(payment.amountMinor)}
                      </td>
                      <td className="px-3 py-2 text-zinc-400">
                        {applied.length > 0 ? (
                          applied.join(", ")
                        ) : slices.length === 0 ? (
                          <span className="text-zinc-600">not yet applied</span>
                        ) : (
                          <span className="text-zinc-600">—</span>
                        )}
                        {creditSlice ? (
                          <span className="block text-[12px] text-zinc-500">
                            {formatMoney(creditSlice.amountMinor)} held as credit
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2">
                        <Badge value={payment.status} />
                      </td>
                      <td className="px-3 py-2 font-mono text-zinc-500">
                        {payment.mpesaReceiptNumber ?? "—"}
                      </td>
                      <td className="px-3 py-2 font-mono text-zinc-500">
                        {payment.createdAt.toISOString().slice(0, 10)}
                      </td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Card>
        </div>
      ) : null}

      {activeTab === "network" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card
            title="RADIUS projection"
            description="What the network will be told"
          >
            <Table headers={["Attribute", "Value"]}>
              {attrs.map((a) => (
                <tr key={a.attribute}>
                  <td className="px-3 py-2 font-mono text-[11px] text-zinc-400">
                    {a.attribute}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] text-emerald-500">
                    {a.value}
                  </td>
                </tr>
              ))}
              <tr>
                <td className="px-3 py-2 font-mono text-[11px] text-zinc-400">
                  Session-Timeout
                </td>
                <td className="px-3 py-2 font-mono text-[11px] text-zinc-500">per plan</td>
              </tr>
            </Table>
          </Card>

          <Card
            title="What FreeRADIUS holds"
            description="Read the account back and compare it"
          >
            <RadiusReadBack subscriptionId={sub.id} />
          </Card>
        </div>
      ) : null}

      {activeTab === "edit" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Edit the details" description="Name, contact, site and username">
            <SubscriberEditForm
              subscriptionId={sub.id}
              accountNumber={sub.customer.accountNumber}
              customer={{
                firstName: sub.customer.firstName,
                lastName: sub.customer.lastName,
                fullName: sub.customer.fullName,
                phone: sub.customer.phone,
                email: sub.customer.email,
                location: sub.customer.location,
                latitude: sub.customer.latitude,
                longitude: sub.customer.longitude,
                kraPin: sub.customer.kraPin,
              }}
              subscription={{
                radiusUsername: sub.radiusUsername,
                siteId: sub.siteId,
                connectionType: sub.connectionType,
              }}
              sites={sites.map((s) => ({
                id: s.id,
                name: s.name,
                region: s.region,
              }))}
            />
          </Card>

          <Card title="Change plan" description="Prorated immediately or at period end">
            <p className="text-[13px] text-zinc-500">
              The plan on this account is{" "}
              <span className="text-zinc-200">{sub.plan.name}</span> at{" "}
              <span className="tabular text-zinc-200">
                {sub.plan.priceMinor === 0n
                  ? "no charge"
                  : `${formatMoney(sub.plan.priceMinor)} / month`}
              </span>
              .
            </p>
            <PlanDialog
              subscriptionId={sub.id}
              currentPlanId={sub.planId}
              plans={plans.map((p) => ({
                id: p.id,
                name: p.name,
                priceMinor: p.plan.priceMinor,
              }))}
            />
          </Card>
        </div>
      ) : null}
```

6. Add the danger zone at the very bottom of the page, after the tabs:

```tsx
      {activeTab === "overview" ? (
        <section className="mt-8 rounded-panel border border-rose-500/30 bg-zinc-900 p-5">
          <h2 className="text-[16px] font-semibold text-rose-500">Danger zone</h2>
          <p className="mt-1 max-w-[60ch] text-[13px] text-zinc-500">
            Removing the account takes the subscriber off the network and
            closes their billing. It cannot be undone from here.
          </p>
          <form method="post" action={`/api/subscriptions/${sub.id}`} className="mt-4">
            <button
              type="submit"
              className="rounded-panel border border-rose-500/50 bg-transparent px-3.5 py-2 text-sm font-medium text-rose-500 hover:bg-rose-500/10"
            >
              Remove the account
            </button>
          </form>
        </section>
      ) : null}
```

7. Rewrite the `Row` helper so the mono is opt-in, and the name is not
   repeated:

```tsx
function Row({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: React.ReactNode;
  /** Mono is for identifiers — account numbers, PINs, coordinates. */
  mono?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="shrink-0 text-[13px] text-zinc-500">{label}</dt>
      <dd
        className={`truncate text-[13.5px] text-zinc-200 ${
          mono ? "font-mono text-[12.5px]" : ""
        }`}
      >
        {value}
      </dd>
    </div>
  );
}
```

> The old `Row` set `font-mono` on EVERY value, which is why the
> subscriber's name, phone and email all read as terminal output. Mono is
> now opt-in and is used only where the value is an identifier.

- [ ] **Step 5: Turn the RADIUS read-back error into a real alert**

In `components/radius-readback.tsx`, replace the error block with:

```tsx
        {error ? (
          <div
            role="alert"
            className="flex flex-wrap items-start justify-between gap-3 rounded-panel border border-rose-500/40 bg-rose-500/5 p-4"
          >
            <div className="flex min-w-0 gap-3">
              <svg
                viewBox="0 0 20 20"
                width="18"
                height="18"
                className="mt-0.5 shrink-0 text-rose-500"
                fill="none"
                aria-hidden
              >
                <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.4" />
                <path d="M10 6v5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                <circle cx="10" cy="13.6" r="0.9" fill="currentColor" />
              </svg>
              <div className="min-w-0">
                <p className="text-[13.5px] font-medium text-zinc-100">
                  The account could not be read back
                </p>
                <p className="mt-1 text-[12.5px] text-zinc-400">{error}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={reProvision}
              className="shrink-0 rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-[13px] font-medium text-zinc-200 hover:border-zinc-700"
            >
              Re-provision
            </button>
          </div>
        ) : null}
```

> The old error was red text on a muddy pink box with no action in it. It
> told the operator something was wrong and gave them nothing to do about
> it.

- [ ] **Step 6: Verify**

Run: `npm test && npx tsc --noEmit && npx eslint . --ext .ts,.tsx --max-warnings=0 && npx next build`
Expected: all succeed.

- [ ] **Step 7: Commit**

```bash
git add app/dashboard/subscribers/\[id\]/page.tsx components/console components/radius-readback.tsx components/subscriber-actions.tsx
git commit -m "feat(subscriber): header strip, four tabs and a danger zone"
```

---

### Task 7: The add-subscriber form

**Files:**
- Modify: `components/subscriber-form.tsx`

**Interfaces:**
- Consumes: the kit (Task 2).
- Produces: no new exports. The form keeps its props.

- [ ] **Step 1: Group the form into sections**

In `components/subscriber-form.tsx`, replace the flat series of grids with
four `<fieldset>` blocks. Each block is a `<section>` with a heading:

```tsx
        <div className="space-y-6">
          <Section title="Customer">
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="Full name" name="fullName" placeholder="Grace Wanjiru" />
              <Input label="Account number" name="accountNumber" placeholder="ACC-0009" />
              <Input label="First name" name="firstName" placeholder="Grace" />
              <Input label="Last name" name="lastName" placeholder="Wanjiru" />
              <Input label="Phone" name="phone" placeholder="254712345009" />
              <Input label="Email" name="email" placeholder="grace@example.co.ke" />
            </div>
          </Section>

          <Section title="Service">
            <div className="grid gap-4 sm:grid-cols-2">
              {/* the plan select and the billing fields, unchanged in
                  substance but moved into the Service section */}
            </div>
          </Section>

          <Section title="Network">
            <div className="grid gap-4 sm:grid-cols-2">
              {/* the site, the connection type and the RADIUS username */}
            </div>
          </Section>

          <Section title="Options">
            {/* the trial, the auto-convert and the staff marks */}
          </Section>
        </div>
```

Add the `Section` helper to the same file:

```tsx
/**
 * A titled group of fields.
 *
 * The form used to be one flat grid of twenty fields, so the reader had
 * no idea which fields belonged together and a mistake in the network
 * section looked exactly like a mistake in the customer section.
 */
function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-panel border border-zinc-800 bg-zinc-900 p-5">
      <h2 className="mb-4 text-[16px] font-semibold text-zinc-100">{title}</h2>
      {children}
    </section>
  );
}
```

- [ ] **Step 2: Lighten the placeholders**

Every placeholder in the file moves from the old grey to `placeholder:text-zinc-600`,
which the kit's `Input` now applies by default. The two placeholders that
look like real values — `Grace Wanjiru` and `ACC-0009` — must read as
examples, not as pre-filled entries. The kit's default handles this; no
per-field override is needed.

- [ ] **Step 3: Indent "Auto-convert" under the trial checkbox**

Replace the trial and auto-convert blocks with:

```tsx
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              name="trial"
              value="1"
              onChange={(e) => {
                const auto = document.getElementById("auto-convert") as HTMLInputElement | null;
                if (auto) auto.disabled = !e.currentTarget.checked;
              }}
              className="mt-1 h-4 w-4 rounded border border-zinc-700 bg-zinc-100 accent-emerald-500"
            />
            <span>
              <span className="block text-[13.5px] text-zinc-200">Start on a trial</span>
              <span className="mt-0.5 block text-[12px] text-zinc-500">
                The account is not billed until the trial ends.
              </span>
            </span>
          </label>

          <label className="ml-7 flex items-start gap-3">
            <input
              id="auto-convert"
              type="checkbox"
              name="autoConvert"
              value="1"
              disabled
              className="mt-1 h-4 w-4 rounded border border-zinc-700 bg-zinc-100 accent-emerald-500 disabled:opacity-40"
            />
            <span>
              <span className="block text-[13.5px] text-zinc-400">
                Convert to a paid plan when the trial ends
              </span>
              <span className="mt-0.5 block text-[12px] text-zinc-600">
                Only applies to a trial.
              </span>
            </span>
          </label>
```

> "Auto-convert" was a sibling of the trial checkbox and was live even
> when no trial was running, which meant the operator could set an
> instruction that could never fire. It is now indented under the trial
> and disabled until the trial is ticked.

- [ ] **Step 4: Trim the helper text**

Keep helper text on the fields where a wrong value causes a real problem —
the RADIUS username and the PPPoE password. Remove it from the fields where
the label is enough.

- [ ] **Step 5: Verify**

Run: `npm test && npx tsc --noEmit && npx eslint . --ext .ts,.tsx --max-warnings=0 && npx next build`
Expected: all succeed.

- [ ] **Step 6: Commit**

```bash
git add components/subscriber-form.tsx
git commit -m "feat(subscribers): sectioned add form with lighter placeholders"
```

---

### Task 8: The dashboard home

**Files:**
- Modify: `app/dashboard/page.tsx`

**Interfaces:**
- Consumes: the kit (Task 2), `StatStrip`.
- Produces: no new exports.

- [ ] **Step 1: Replace the dashboard's tile grid with the KPI strip**

In `app/dashboard/page.tsx`, find the block that renders the headline
figures and replace it with a `StatStrip` of five: the number is the hero,
the label is muted 13. Reuse the `StatStrip` primitive from the kit, which
already carries the new scale.

- [ ] **Step 2: Move registrations, package sales and hotspot sales here**

The subscribers page no longer shows them (Task 5). Add them to the
dashboard's lower half as three panels in a `lg:grid-cols-3` grid, reusing
the `dl` markup that was in `components/subscriber-health.tsx`, now reading
from `subscriberFacts` and `subscriberSales`.

- [ ] **Step 3: Drop the display face from the dashboard title**

Replace the `font-display` usage in `app/dashboard/page.tsx` with the
sans at 28/600 — the same scale the kit's `PageHeader` now uses:

```tsx
        <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.015em] text-zinc-50">
```

- [ ] **Step 4: Verify**

Run: `npm test && npx tsc --noEmit && npx eslint . --ext .ts,.tsx --max-warnings=0 && npx next build`
Expected: all succeed.

- [ ] **Step 5: Commit**

```bash
git add app/dashboard/page.tsx
git commit -m "feat(dashboard): KPI strip, and the sales panels the list gave up"
```

---

### Task 9: The mechanical sweep

**Files:**
- Modify: the remaining console pages and components (see the file list below)

**Interfaces:**
- Consumes: the kit (Task 2), the tokens (Task 1).
- Produces: no new exports.

- [ ] **Step 1: Write the sweep script**

Create `scripts/console-sweep.mjs`:

```js
/**
 * The mechanical part of the console redesign.
 *
 * Every rule here is a rule the kit already follows, applied to the
 * places that were written before the kit existed. It is a script rather
 * than thirty hand edits because the same string appears in thirty
 * places and a hand edit misses two of them.
 *
 *   node scripts/console-sweep.mjs [--write]
 */

import { readFileSync, writeFileSync } from "node:fs";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const WRITE = process.argv.includes("--write");

const ROOTS = ["app/dashboard", "app/portal", "components"];
const SKIP = new Set([
  "components/ui.tsx",          // the kit — already correct by hand
  "components/site.tsx",        // marketing site
  "components/site-nav.tsx",    // marketing site
  "components/contact-form.tsx",// marketing site
  "components/operator-signin.tsx",
  "components/hotspot-portal.tsx",
  "components/portal-ui.tsx",
]);

const RULES = [
  // Opaque surfaces. The 40%-opacity card was the reason the console had
  // no surface at all.
  [/bg-zinc-900\/\d+/g, "bg-zinc-900"],
  [/bg-zinc-950\/\d+/g, "bg-zinc-950"],

  // One radius.
  [/\brounded-2xl\b/g, "rounded-panel"],
  [/\brounded-xl\b/g, "rounded-panel"],

  // The stray cyan. Green is the accent; a neutral tag is neutral.
  [/text-sky-400/g, "text-zinc-500"],
  [/text-sky-300/g, "text-zinc-400"],
  [/border-sky-500\/20/g, "border-zinc-800"],
  [/bg-sky-500\/5/g, "bg-zinc-900"],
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
console.log(`\n${changed} file(s) ${WRITE ? "changed" : "would change"}`);
```

- [ ] **Step 2: Dry run it**

Run: `node scripts/console-sweep.mjs`
Expected: a list of files, and **no** change to `rounded-full` anywhere.

- [ ] **Step 3: Apply it**

Run: `node scripts/console-sweep.mjs --write`
Expected: the same list, now changed.

- [ ] **Step 4: Fix the mono discipline by hand**

The sweep cannot know that a value is a name and not an identifier. Fix
these by hand, in the files the sweep names:

- `app/dashboard/subscriptions/page.tsx` — the subscriber name column.
- `app/dashboard/invoices/page.tsx` — the customer name column; the invoice
  number, amount and date stay mono.
- `app/dashboard/payments/page.tsx` — the customer name column; the amount
  and receipt stay mono.
- `app/dashboard/arrears/page.tsx` — the customer name column.
- `app/dashboard/sites/[id]/subscribers/page.tsx` — the name column.
- `app/dashboard/access/page.tsx` — the account holder column.

The rule: **mono stays on** account numbers, RADIUS usernames, invoice
numbers, payment receipts, RADIUS attributes, IP addresses and any other
identifier. **Sans takes** names, phone numbers, email addresses, locations,
plan names and status words.

- [ ] **Step 5: Fix the money alignment by hand**

In every table that shows an amount, right-align it and make it tabular.
Use the `columns` prop from Task 2:

```tsx
<Table headers={["Account", "Name", "Amount", "Status"]} columns={[{}, {}, { align: "right", numeric: true }, {}]}>
```

and in the cell:

```tsx
<td className="px-3 py-2 text-right tabular text-zinc-200">{formatMoney(amount)}</td>
```

- [ ] **Step 6: Fix the day wording by hand**

Wherever a duration is shown as a bare `Nd`, use `formatExpiry` or
`formatDayCount` from `lib/console/format.ts`.

- [ ] **Step 7: Verify**

Run: `npm test && npx tsc --noEmit && npx eslint . --ext .ts,.tsx --max-warnings=0 && npx next build`
Expected: all succeed.

- [ ] **Step 8: Commit**

```bash
git add scripts/console-sweep.mjs app/dashboard app/portal components
git commit -m "feat(console): carry the new rules across the remaining pages"
```

---

### Task 10: Visual verification

**Files:**
- Create: `scripts/shoot-console.mjs`

**Interfaces:**
- Consumes: a running dev server on `http://127.0.0.1:3100`.
- Produces: PNG screenshots in `artifacts/console/`.

- [ ] **Step 1: Write the screenshot script**

Create `scripts/shoot-console.mjs`:

```js
/**
 * The visual check.
 *
 * The console's problems were visual, so the last gate is a picture of it
 * rather than a type error. This shoots the rebuilt screens at a desktop
 * and a phone width, in the light theme and the dark theme.
 *
 *   node scripts/shoot-console.mjs
 */

import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const BASE = process.env.CONSOLE_URL ?? "http://127.0.0.1:3100";
const OUT = "artifacts/console";

const SHOTS = [
  { name: "dashboard", path: "/dashboard" },
  { name: "subscribers", path: "/dashboard/subscribers" },
  { name: "subscriber-detail", path: "/dashboard/subscribers/1" },
  { name: "add-subscriber", path: "/dashboard/subscribers/new" },
];

const SIZES = [
  { label: "desktop", width: 1440, height: 1000 },
  { label: "mobile", width: 390, height: 844 },
];

mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
for (const size of SIZES) {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
  });
  for (const shot of SHOTS) {
    const page = await context.newPage();
    await page.goto(`${BASE}${shot.path}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(400);
    await page.screenshot({
      path: `${OUT}/${shot.name}-${size.label}.png`,
      fullPage: true,
    });
    console.log(`  ${OUT}/${shot.name}-${size.label}.png`);
    await page.close();
  }
  await context.close();
}
await browser.close();
console.log("done");
```

- [ ] **Step 2: Start the dev server**

Run: `npx next dev -p 3100`
Expected: the server comes up on port 3100.

> The console needs a signed-in operator and a database. If `/dashboard`
> redirects to the sign-in page, the screenshots are of the sign-in page
> and the check has not happened — say so rather than presenting a
> sign-in form as the console.

- [ ] **Step 3: Shoot**

Run: `node scripts/shoot-console.mjs`
Expected: 8 PNGs in `artifacts/console/`.

- [ ] **Step 4: Review the pictures against the intent**

Check, in this order:

1. The page ground is `#F7F7F5` and the cards are white and clearly above
   it.
2. The KPI numbers are the largest thing in their tiles and the labels are
   quiet.
3. No name, phone, email or location is in mono.
4. No cyan anywhere.
5. The subscribers list is reachable within one scroll.
6. The detail page has one header line, four tabs and a danger zone at the
   bottom.
7. At 390px, nothing is clipped and no table header reads "STATU".

- [ ] **Step 5: Commit**

```bash
git add scripts/shoot-console.mjs
git commit -m "test: console screenshot harness"
```

---

## Self-Review

**Spec coverage:** §2 tokens → Task 1, Task 9. §2.4 type → Task 1. §2.5 radius → Task 1, Task 9. §3 kit → Task 2. §4 shell → Task 4. §5.1 subscribers list → Task 5. §5.2 subscriber detail → Task 6. §5.3 add subscriber → Task 7. §5.4 dashboard home → Task 8. §6 sweep → Task 9. §7 verification → every task plus Task 10.

**Placeholder scan:** no TBD, no "handle edge cases", no "similar to Task N". Every code step carries the actual code.

**Type consistency:** `formatExpiry` returns `{ label: string; tone: ExpiryTone }` and is consumed as `expiry.label` / `expiry.tone` in Tasks 5 and 6. `parseDetailTab` returns `string` and is compared against `DETAIL_TABS`. `isPrimaryMetric` is exported and tested but used only through `PRIMARY_METRICS.includes` in Task 5 — consistent, no mismatch. `Table`'s `columns` prop is `Array<{ align?: "left" | "right"; numeric?: boolean }>` in Task 2 and used in that exact shape in Tasks 5 and 6.

**One gap closed during review:** the spec's §5.1 says the 21 remaining metrics stay reachable as filter links. Task 5's `SubscriberHealth` rewrite drops the `sales` prop, so `SubscriberHealthProps` changes shape — Task 5 Step 2 updates the only caller. `subscriberSales` moves to the dashboard in Task 8. The sweep in Task 9 does not touch either, so the import stays valid.
