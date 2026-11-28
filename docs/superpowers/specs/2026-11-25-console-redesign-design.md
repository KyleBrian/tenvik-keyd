# Tenvik Console Redesign — Design Specification

**Date:** 2026-11-25
**Status:** Approved
**Scope:** The entire operator console (`/dashboard/*`), the customer portal (`/portal/*`) and the shared UI kit.
**Deliverable:** Real code in the production Next.js application. No throwaway mockups.

---

## 1. Why this is a redesign and not a restyle

The console is 30 dashboard pages and 36 components. Every one of them is drawn
with the same kit (`components/ui.tsx`) and the same tokens
(`app/globals.css` + `tailwind.config.ts`). The leverage is therefore
concentrated:

| Primitive | Files using it |
|---|---|
| `Card` | 38 |
| `EmptyState` | 28 |
| `Badge` | 23 |
| `Table` | 17 |
| `Button` | 14 |

So the work is **five layers**, not thirty rewrites. The token layer and the kit
layer restyle the whole console by themselves; the screen rebuilds then fix the
four screens that are structurally wrong rather than merely ugly.

### 1.1 The mechanical root cause of "no contrast between layers"

`components/ui.tsx:49` gives every `Card` the background `bg-zinc-900/40` —
white at **40% opacity**. `Stat` uses `/40`, `StatStrip` `/70`, `Kpi` `/50`.

In the light theme the page ground is `#EEF2EC`. White at 40% over that ground
resolves to roughly `#F5F7F3` — visually indistinguishable from the ground
itself. The console has no opaque surface anywhere: the card and the page are
the same colour, which is precisely the "no contrast between layers" symptom.

**Fix:** every console surface becomes opaque. This one change restores the
layer separation that the whole colour scheme was missing.

### 1.2 The confirmed defect list

Every point in the incoming critique was checked against the source and found
accurate:

| Defect | Location |
|---|---|
| Monospace on names, phones, emails | `app/dashboard/subscribers/[id]/page.tsx:489` (`Row` sets `font-mono` on every value) |
| Pale-green wallpaper | `app/globals.css:53` (`--c-zinc-950: 238 242 236`) |
| Inverted stat tiles | `components/subscriber-health.tsx:61-66` — count is `text-[11.5px] uppercase`, label `text-[13px]`; the number is smaller than its label |
| 25 stat tiles | `lib/subscriber-metrics.ts` — `METRICS` has 25 entries |
| 10+ cards on the detail page | `app/dashboard/subscribers/[id]/page.tsx` — Account, Service, Money, Actions, FreeRADIUS, RADIUS projection, Edit, Change plan, Bills, Payments |
| Name shown three times | `PageHeader` title, `Account` → "Name", `Account` → "First / last" |
| Stray cyan | `text-sky-400` at `[id]/page.tsx:256` (credit), `:460` (held as credit), `subscribers/page.tsx:241` (staff tag) |
| Cryptic `7d` | `app/dashboard/subscribers/page.tsx:274` |
| Clipped sidebar | `components/app-shell.tsx:76` — fixed `w-60`, ~25 items, mask-fade hides the clipping |

---

## 2. Layer 1 — Tokens

**File:** `app/globals.css`, `tailwind.config.ts`, `app/layout.tsx`

The themed-ramp architecture is kept. It is good engineering: the markup does
not know which theme it is in, and the dark theme keeps working for free. Only
the **values** change.

### 2.1 The console light theme

| Role | Token | Current | New |
|---|---|---|---|
| Page ground | `zinc-950` | `#EEF2EC` | **`#F7F7F5`** |
| Card surface | `zinc-900` | `#FFFFFF` | `#FFFFFF` (unchanged; opacity removed from usage) |
| Hairline | `zinc-800` | `#D8DED2` | **`#E6E6E1`** |
| Strong rule | `zinc-700` | `#C1C9BC` | **`#D3D3CE`** |
| Faint text | `zinc-600` | `#6F796E` | **`#6F737A`** |
| Muted text | `zinc-500` | `#545F56` | **`#5F636A`** |
| Secondary text | `zinc-400` | `#3C463E` | **`#454A52`** |
| Heading | `zinc-100` | `#121815` | **`#16191C`** |

Contrast against the `#FFFFFF` card surface, computed not eyeballed:

| Token | Contrast | Verdict |
|---|---|---|
| `zinc-600` faint | 4.76:1 | AA — eyebrows, labels, axis labels only |
| `zinc-500` muted | 6.04:1 | AA — body secondary text |
| `zinc-400` secondary | 8.92:1 | AA — body text |
| `zinc-100` heading | 15.6:1 | AAA |

The old contract was "zinc-600 is faint, 4.6:1; zinc-500 is muted, 7.0:1".
The new ramp keeps every step at or above its old contract.

### 2.2 The accent

The brand green `#1F6F5C` stays `emerald-400` — it is the accent that carries
words on paper (5.4:1) and it is the same green the marketing site uses
(`viridian`), so the console and the site remain one product on one material.

A deeper step is introduced as the fill colour:

- `emerald-500` → **`#0E5A46`** (8.17:1 against white — the primary button fill,
  and the sample's accent)
- `emerald-600` → **`#0B4B3A`**

Green stops being the wallpaper. It is the accent and it is used sparingly.

### 2.3 The dark theme

Retuned from blue-black to the warm-neutral family the sample uses, so both
themes are made of one material:

| Role | Current | New |
|---|---|---|
| Page ground | `#0B0E12` | `#111412` |
| Card | `#131820` | `#1A1E1C` |
| Hairline | `#232B36` | `#2B312E` |
| Muted text | `#7A8797` | `#9AA39E` |
| Heading | `#EEF2F5` | `#ECEFED` |
| Accent | `#2E9E82` | `#4FC3A1` |
| Danger | `#E06865` | `#F2877D` |
| Attention | `#D98B5A` | `#E8B14F` |

### 2.4 Type

**Figtree becomes the product sans.** It is added to the Google Fonts link in
`app/layout.tsx` and replaces IBM Plex Sans in `fontFamily.sans`.

- **Figtree** — UI sans. Names, labels, buttons, body text.
- **IBM Plex Mono** — unchanged. Account numbers, RADIUS usernames, invoice
  numbers, RADIUS attributes, IP addresses, tabular figures.
- **Archivo** — drops out of the **console**. It is condensed and reads as an
  equipment label; the approved type scale asks for a section title at 16/600
  and a page title at 28/600 with no display face. Archivo stays on the
  **marketing site**, where it is the statement face.

The marketing site's body text also becomes Figtree, because `fontFamily.sans`
is global. This is a one-line revert in `tailwind.config.ts:303` if it proves
wrong.

### 2.5 Radius

One radius for the console: **10px**, exposed as `rounded-panel`.
`rounded-card` (16px) stays for the marketing site.

### 2.6 The type scale

| Role | Size / weight |
|---|---|
| Page title | 28 / 600 |
| Section title | 16 / 600 |
| Body | 14 / 400 |
| Label | 12 uppercase or muted 13 |
| KPI number | 30 / 500 |

Spacing moves to 8px steps.

---

## 3. Layer 2 — The kit

**File:** `components/ui.tsx`

### 3.1 `Card`

Opaque `bg-zinc-900`, 1px `border-zinc-800`, `rounded-panel`. Title is Figtree
16/600, not Archivo. The `tone` hairline (`accent` / `attention`) is kept —
it is a good idea and it is not what is broken.

### 3.2 `PageHeader`

28/600 Figtree title. Slots for an eyebrow and a breadcrumb. The description
line drops to muted 13.

### 3.3 `Stat`, `StatStrip`, `Kpi`

**The number is the hero.** The label sits above it, small and muted (13px);
the number sits below it at 30/500. This is the inverse of the current
`MetricTile`, where the count is `text-[11.5px] uppercase` and the label is
`text-[13px]` — the number is currently smaller than the label it belongs to.
`StatStrip` already has the right order and only needs the scale; `Stat` and
`Kpi` are brought into line with it.

`splitCurrency` is kept: it is a good idea and it is not what is broken.

### 3.4 `Table`

Row hover, hairline separators, sticky-optional header, a scroll container
with an edge affordance. Money columns are right-aligned via a per-column
alignment prop, so `Table` itself owns the rule rather than each page.

### 3.5 `Badge`

Pills are kept. A `neutral` tone is added. The stray `text-sky-400` usages are
removed — the staff tag becomes neutral grey, credit becomes the accent, and
"held as credit" becomes muted text.

### 3.6 `Button`

- **primary** — flat `bg-emerald-500` (`#0E5A46`), white text. The
  `brand-gradient` is removed from the console: the gradient is the marketing
  site's one loud moment, and the approved direction is green as accent, not
  wallpaper.
- **secondary** — white surface, 1px hairline, ink text.
- **danger** — transparent, 1px red border, red text.
- **ghost** — muted text, no surface until hover.

All at `rounded-panel` (10px).

### 3.7 `Input`, `Select`

Placeholders visibly lighter than real values (`zinc-600` on a `zinc-100`
field). Labels are muted 13. `rounded-panel`.

### 3.8 New primitives

Only what the screens need: `KpiStrip`, `Tabs`, `DangerZone`, `Toolbar`.

---

## 4. Layer 3 — The shell

**File:** `components/app-shell.tsx`

- Sidebar groups become collapsible. **Network** collapses by default.
- The nav scrolls with a proper fade and the sign-out block is pinned to the
  bottom of the panel. "Sites" is no longer clipped.
- Mobile gets a drawer navigation. The current `lg:hidden` header — which
  shows only the organisation switcher and gives no way to navigate — is
  replaced.
- The shell paints the new `#F7F7F5` ground.

The routing registry in `lib/routes.ts` is **not** restructured. Its rules are
load-bearing: a dynamic path that reaches the sidebar 500s the entire console
(`dynamic: true` + `hidden: true` are both required). Group collapse is a
presentation concern and is implemented in the shell.

---

## 5. Layer 4 — The four screens

### 5.1 Subscribers list — `app/dashboard/subscribers/page.tsx`

- A **4-KPI strip**: Online, Active, Expiring soon, Expired.
- The table sits **directly under** the strip.
- Registrations, package sales and hotspot sales move to the Dashboard and
  Reports pages.
- The remaining 21 metrics stay reachable as filter links in an **"All
  metrics"** menu. **No functionality is deleted** — it stops occupying three
  screens.
- Table fixes: money right-aligned, account numbers `nowrap`, "Pause" becomes
  a quiet icon button, `7d` becomes `in 2d` / `overdue 2d`, row hover.
- Mobile: rows become stacked cards (name + status on top, plan and period
  below).

### 5.2 Subscriber detail — `app/dashboard/subscribers/[id]/page.tsx`

- **Header strip**: name, status pill, plan, paid until, owes — one line.
  Primary actions (Pause, Extend) as buttons on the right, plus a `⋯` menu
  holding Refresh, Set password, Mark as staff and Change account number.
- **Tabs**: Overview, Billing, Network, Edit. Driven by `?tab=` so the page
  works without JavaScript and every tab is linkable. Bills and Payments go
  under Billing; RADIUS projection and the read-back go together under
  Network; Edit becomes inline editing, not a card.
- **Danger zone** at the bottom: "Remove account" with a red outline, visually
  distinct from "Change account number".
- **Change plan** becomes a small modal opened from the plan row — a rare
  action does not deserve a permanent card.
- The name appears once. "First / last" is dropped from the read view.
- The RADIUS read-back error becomes a proper alert with an icon, a stronger
  border and a **Re-provision** button inside it.
- Mobile: the header strip wraps; the tabs scroll horizontally.

### 5.3 Add subscriber — `app/dashboard/subscribers/new/page.tsx`

- The form is grouped into **Customer / Service / Network / Options** instead
  of one flat grid.
- Placeholders are clearly lighter than filled values, so "Grace Wanjiru" and
  "ACC-0022" cannot be mistaken for real entries.
- Helper text is kept only where it prevents mistakes — username, password.
- "Auto-convert" is indented under the trial checkbox and disabled until the
  trial is ticked.

### 5.4 Dashboard home — `app/dashboard/page.tsx`

KPI strip, using the new `KpiStrip`.

---

## 6. Layer 5 — The mechanical sweep

Applied across the remaining ~26 dashboard pages and the console components:

| Change | Rule |
|---|---|
| Opaque surfaces | `bg-zinc-900/40`, `/50`, `/70` → `bg-zinc-900` |
| Radius | `rounded-2xl`, `rounded-xl`, `rounded-lg` → `rounded-panel` (10px) |
| Cyan | `text-sky-400` → neutral / accent per meaning |
| Mono discipline | mono stays on account numbers, RADIUS usernames, invoice numbers, attributes, IPs; sans takes names, phones, emails, locations, plan names, statuses |
| Money | right-aligned, tabular |
| Duration wording | `7d` → `in 7d`; negative → `overdue 7d` |
| Labels | the uppercase-eyebrow treatment is replaced by the muted-13 label |

---

## 7. Verification

Every phase must pass, in this order:

1. `npx tsc --noEmit` — no new type errors.
2. `npx eslint . --ext .ts,.tsx --max-warnings=0` — the repo's own lint gate.
3. `npx next build` — the production build must succeed.
4. Chromium screenshots of the four rebuilt screens at 1440px and 390px, in
   light and dark themes, checked against the design intent.

---

## 8. Risks

| Risk | Mitigation |
|---|---|
| Translucent panels are load-bearing for some dark-mode contrast | Every opacity removal is checked against both themes in the screenshot pass |
| `fontFamily.sans` is global, so the marketing site changes | One-line revert; flagged to the user |
| `rounded-panel` sed touches marketing components | The sweep is scoped to `app/dashboard/**`, `app/portal/**` and console-only component files |
| A dynamic route reaching the sidebar 500s the console | `lib/routes.ts` is not restructured; `lib/routes.test.ts` and `lib/routing.test.ts` still run |
| The 25 metrics are reduced to 4 visible KPIs | Nothing is deleted — the other 21 remain as filter links in "All metrics" |
