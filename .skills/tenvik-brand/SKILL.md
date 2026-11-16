---
name: tenvik-brand
description: |
  The Tenvik design system: palette, type, spacing rhythm, surfaces, motion and
  responsive rules for the marketing site, the operator console and the customer
  portal. Use when adding or changing any Tenvik UI — landing page sections,
  buttons, cards, forms, tables, dashboards, charts — or when choosing colours,
  type sizes, paddings, radii or shadows. Use when a screen "feels off", when a
  page needs to be made responsive, or when aligning the web app with macOS /
  Apple HIG spacing and materials. Also use when auditing contrast, focus
  visibility or WCAG 2.2 AA compliance. Do NOT use for backend, API, database
  or billing-logic work, and do NOT introduce a second accent colour — the brand
  has exactly one.
---

# Tenvik Brand

Tenvik is billing infrastructure for internet service providers. The product is
about **records** — a ledger, a journal, a receipt — so it looks like records, not
like a generic SaaS dashboard.

## Inputs to collect

- Which surface the work lands on: **site** (light, marketing), **console**
  (themed, operator), or **portal** (customer).
- Whether the change is a new surface or a change to an existing one. New
  surfaces get the tokens below; existing ones keep their structure.

Do not ask for these if the file path already answers them.

## Procedure

1. **Identify the surface and read its tokens before writing markup.**
   - Site: `app/globals.css` `:root`, `tailwind.config.ts` `colors.bone/paper/hair/ink/viridian/copper`.
   - Console: the same file's `.dark` block, plus `zinc-*` / `emerald-*` / `amber-*` / `rose-*`.
   Reason: the console and the site use the *same class names* with different
   values per theme. Reading the wrong block produces a colour that passes on
   one surface and fails on the other.

2. **Use exactly one accent.** Viridian (`viridian` / `emerald-400`) carries
   words and the primary action. Copper (`copper`) marks attention — dunning,
   throttling, a limit, a caveat. Rose marks danger. Nothing else is coloured.
   Reason: two accents in one product is how a marketing site and an operator
   console end up looking like two different products.

3. **Space on the macOS rhythm, not on ad-hoc values.** The base grid is 4px;
   the window margin is 20px; related controls are 8px apart; groups are 20px
   apart. The named tokens in `tailwind.config.ts` encode this — use
   `px-gutter`, `py-section`, `gap-gutter`, `h-control` rather than `px-6`,
   `py-16`, `gap-6`, `h-9`. Full table: `references/spacing.md`.
   Reason: the rhythm is what makes the site read as considered. Mixed
   paddings are the single loudest tell of an unbuilt interface.

4. **Let structure come from hairlines, not shadows.** A panel is
   `rounded-card border border-hair bg-paper`. Shadows are diffusion only
   (`shadow-card`, `shadow-lift`). Reason: the brand is a ledger; a ledger is
   ruled, not embossed.

5. **Give every focusable element a visible focus ring.** `outline-none` without
   a `focus-visible` replacement is a WCAG 2.2 AA failure. Use the global
   `:focus-visible` rule in `app/globals.css`; do not remove it per-component.
   Reason: keyboard and switch-control users navigate by the ring. It is not
   decoration.

6. **Size controls for the input device, not for the mouse.** On pointer
   devices a control is compact (`h-control`, 36px); on touch it is 44px.
   Reason: Apple's macOS controls are 22–28pt tall because a mouse is precise; a
   finger is not.

7. **Respect the OS preferences.** `prefers-reduced-motion` and
   `prefers-reduced-transparency` both need a real fallback, not a comment.
   The site already ships a motion fallback and a `<noscript>` reveal escape in
   `app/layout.tsx` — keep them working.
   Reason: the reveal animation hides content by default; without the escapes
   the page is blank for some readers.

8. **Make it responsive by reordering, not by shrinking.** Below `md`, a
   two-column layout becomes one column in reading order. Below `lg`, the
   three-column grids become one. Text never drops below 14px; a heading never
   relies on a `ch` cap that only fits at desktop.
   Reason: a layout that survives a 360px viewport is the baseline, not the
   exception.

9. **Check contrast against the actual surface.** `ink-faint` is 4.6:1 on
   `bone` but only 3.3:1 on the dark console panel, so it is never body text
   there. Full numbers: `references/palette.md`.
   Reason: the console's greys and the site's greys are different ramps with
   different values; a colour verified on paper is not verified at 2am.

## Output contract

- Markup that uses the named tokens (`px-gutter`, `py-section`, `h-control`),
  not raw padding utilities, when the value is one the system already defines.
- No new accent colours. No new font families. No new shadow system.
- A visible focus ring on every focusable element.
- For a new component, a recipe in `references/components.md` followed rather
  than an improvisation.

## Failure handling

- **A value is not in the token set and does not fit the grid** → round to the
  nearest 4px step and add the token, rather than adding a one-off value that
  the next contributor will not know about.
- **The console and the site genuinely need different colours** → do not fork
  the palette. Add a CSS variable that changes per theme, and point both class
  names at it, the way `zinc-*` already works.
- **A layout cannot be made responsive** → reduce the content, not the type
  size. A section with four facts becomes two columns on tablet and one on a
  phone; it does not become four columns of 10px text.
- **The design is being overhauled wholesale** → read `references/palette.md`
  first, and change the token layer, never the markup. The markup is the cheap
  part to change twice.

## Examples

**Input:** "Add a comparison table to the pricing page."
**Output:** A `<FactTable>`-style table — hairline rows, `divide-y divide-hair`,
no zebra, no vertical rules — inside `mx-auto max-w-site px-gutter`, with
`py-section` above it. Header cells in `font-mono text-[11px] uppercase
tracking-[0.1em] text-ink-faint`. Nothing coloured except the plan names, and
those only if a plan is the recommended one.

**Input:** "Make the hero section match the rest of the page's spacing."
**Output:** Replace `pb-16 pt-14 md:pb-24 md:pt-20` with the section rhythm from
`references/spacing.md` — `pb-section-tight pt-section` — and confirm the
headline still clears the fold at 1440×900 with the price row visible.
