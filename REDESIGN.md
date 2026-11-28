# Tenvik console redesign

A full redesign of the operator console (`/dashboard/*`) and the customer
portal (`/portal/*`), built on the production codebase rather than on a
mockup.

- **Spec:** `docs/superpowers/specs/2026-11-25-console-redesign-design.md`
- **Plan:** `docs/superpowers/plans/2026-11-25-console-redesign.md`
- **Screenshots:** `artifacts/console/`
- **Git:** the baseline is commit `c2c0789`; every change since is one
  reviewable commit. `git diff c2c0789..HEAD` is the whole redesign.

---

## What was actually wrong

Every point in the incoming critique was checked against the source and
found accurate. One of them turned out to have a mechanical cause, which
is the single biggest change in this package:

> **Every console card was white at 40% opacity** (`bg-zinc-900/40`),
> sitting on a sage page ground. White at 40% over `#EEF2EC` resolves to
> about `#F5F7F3` — a colour almost identical to the ground itself.

So the console had no surface. The card and the page were the same colour,
which is exactly why "the layers have no contrast between them". Every
console surface is now opaque.

The other confirmed defects, all fixed:

| Defect | Where it was |
|---|---|
| Monospace on names, phones, emails | `Row` set `font-mono` on every value |
| Pale-green wallpaper | `--c-zinc-950: 238 242 236` |
| Inverted stat tiles — count smaller than its label | `subscriber-health.tsx` |
| 25 metric tiles pushing the list three screens down | `METRICS` |
| 10+ cards on the detail page, name shown three times | `subscribers/[id]/page.tsx` |
| Stray cyan on credit, "held as credit" and the staff tag | `text-sky-400` |
| Cryptic `7d` | `subscribers/page.tsx` |
| Clipped sidebar | `app-shell.tsx` |

---

## What changed

### 1. Tokens (`app/globals.css`, `tailwind.config.ts`, `app/layout.tsx`)

The themed-ramp architecture is kept — the markup does not know which theme
it is in, and the dark theme keeps working. Only the **values** changed.

- Page ground `#F7F7F5` (was pale sage `#EEF2EC`), cards opaque white
- Ink ladder neutralised and contrast-checked: faint 4.76:1, muted 6.04:1,
  secondary 8.92:1, headings 15.63:1
- Dark theme moved from blue-black to the same warm-neutral material
- **Figtree** replaces IBM Plex Sans as the product sans; IBM Plex Mono
  stays for identifiers and figures; Archivo drops out of the console and
  stays on the marketing site
- One radius: `rounded-panel`, 10px

### 2. The kit (`components/ui.tsx`)

Used by 38 files (`Card`), 28 (`EmptyState`), 23 (`Badge`), 17 (`Table`),
14 (`Button`) — so this is where the console changed shape.

- `Card`, `Stat`, `StatStrip`, `Kpi`: opaque surfaces, figure as the hero at
  30/500 with a muted 13px label
- `Table`: row hover, per-column alignment so money is right-aligned and
  tabular, headers that are labels rather than uppercase eyebrows
- `Button`: flat `#0E5A46` primary (the gradient is the marketing site's
  one loud moment), white secondary, outlined danger
- `Input`/`Select`: placeholders visibly lighter than real values, so
  "Grace Wanjiru" can never be mistaken for a pre-filled entry

### 3. Shell (`components/app-shell.tsx`)

Collapsible navigation groups, Network closed by default so the last row is
no longer clipped, and a real mobile drawer — the old small-screen header
gave the operator no way to reach a page at all.

### 4. The four screens that were structurally wrong

- **Subscribers list** — four KPI tiles (Online, Active, Expiring soon,
  Expired) with the figure as the hero, then the table directly under. The
  other 21 metrics are one click away in "All metrics"; **nothing was
  deleted**.
- **Subscriber detail** — header strip (name · status · plan · paid until ·
  owes) with Pause and Extend as buttons and everything rare behind `⋯`;
  tabs **Overview / Billing / Network / Edit**, driven by `?tab=` so the
  page works without JavaScript and every tab is linkable; danger zone last,
  outlined in red, behind a confirmation that names the account.
- **Add subscriber** — sectioned into Customer / Service / Network /
  Options; helper text only where a wrong value causes a real problem;
  "Auto-convert" indented under the trial checkbox and disabled until the
  trial is ticked.
- **Dashboard home** — the registrations, package sales, hotspot sales and
  max-login-requests panels the list gave up, moved here.

### 5. The sweep (`scripts/console-sweep.mjs`)

53 files carried the same rules by script rather than by hand: opaque
surfaces, one radius, no cyan, the muted label, the accent steps.

---

## Two accessibility decisions worth knowing about

**The accent has two steps, on purpose.** `emerald-400` is the step that
*carries words* — 5.4:1 on white in the light theme, 5.06:1 on the dark card
in the dark one. `emerald-500` is the step that *fills a button*, because it
has to carry the button's own white label. The dark theme's `emerald-500`
was retuned to `#187658` for that reason: at the old `#25936D`, white button
text sat at 3.83:1, under AA.

**Dates are compared as calendar days, not as instants.** A period ending at
18:00 today has six hours left, and rounding that up to "1 day" says it ends
tomorrow — a different statement, and the one an operator would act on. The
rule lives in `lib/console/format.ts` and is tested against a fixed clock.

---

## Running it

```bash
pnpm install
cp .env.example .env          # fill in DATABASE_URL / POSTGRES_PRISMA_URL / APP_ENCRYPTION_KEY
pnpm db:push                  # schema
pnpm db:migrate               # the SQL migrations — these create the Postgres FUNCTIONS
pnpm build
```

`prisma db push` alone is not enough: several console features read from
functions (`fn_attention_summary`, and others) created by
`prisma/migrations/*.sql`.

### Verification

```bash
pnpm typecheck                # tsc --noEmit
pnpm lint                     # eslint --max-warnings=0
pnpm test                     # vitest — 16 tests
pnpm build                    # the production build
```

### Looking at it

```bash
npx tsx scripts/seed-console.ts   # 13 subscribers in every state
npx next dev -p 3100
node scripts/shoot-console.mjs     # screenshots to artifacts/console/
```

The seed signs in as `operator@riverside.co.ke` / `Tenvik#2026`.

---

## Notes for the reviewer

- The customer portal was swept along with the console: it shares the token
  system, so leaving it half-converted would have produced two products.
  The **marketing site was deliberately left alone** — it has its own
  editorial type system and its own paper.
- `components/ui/button.tsx` is a vendored shadcn primitive this project
  does not import. It was left untouched.
- `lib/routes.ts` was **not** restructured. Its rules are load-bearing: a
  dynamic route that reaches the sidebar 500s the entire console. Group
  collapse is a presentation concern and lives in the shell.
- `fontFamily.sans` is global, so the marketing site's body text also
  switched to Figtree. One-line revert in `tailwind.config.ts` if unwanted.
