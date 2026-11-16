# Tenvik design system

The contract for how Tenvik looks. It is the same content as the
`tenvik-brand` skill in `.skills/tenvik-brand/` — the skill is what an agent
loads, this file is what a person reads.

If you change a token here, change it in `tailwind.config.ts` or
`app/globals.css` too. There is exactly one place where each value is
decided.

---

## The idea

Tenvik is billing infrastructure for internet service providers. The product
is about **records** — a ledger, a journal, a receipt — so it looks like
records and not like a generic SaaS dashboard.

Three rules carry the identity:

1. **One accent.** Viridian carries words and the primary action. It is the
   only saturated colour on a page.
2. **Structure comes from hairlines, not shadows.** A panel is a border and a
   background. Shadows are diffusion, never structure.
3. **The page is quiet so the numbers can be loud.** The hero leads with a
   ledger, not a slogan.

## Surfaces

| | Site | Console |
|---|---|---|
| Ground | `bone` `#EFF2EC` | `zinc-950` |
| Panel | `paper` `#FBFCFA` | `zinc-900` |
| Hairline | `hair` `#DCE0D6` | `zinc-800` |
| Body text | `ink` `#121815` | `zinc-400` |
| Muted text | `ink-muted` `#4E5A52` | `zinc-500` |
| Faint text | `ink-faint` `#657066` | `zinc-600` (never body text) |
| Accent | `viridian` `#1F6F5C` | `emerald-400` |
| Attention | `copper` `#C4703F` | `amber-400` |
| Danger | `rose` | `rose-400` |

The console is themed through CSS variables, so `bg-zinc-900` is the card
surface in both themes and the markup does not know which one it is in.

**`bone` is ledger stock, not cream.** A warm ground plus a serif plus a
terracotta accent is the default SaaS answer, and a default answer is not an
identity.

## Type

| Role | Face | Size |
|---|---|---|
| Display | Archivo, width axis at 87.5% | 30–62px, never below 28px |
| Body | IBM Plex Sans | 15–19px |
| Figures | IBM Plex Mono, tabular | 11–30px |

The display face is for statements. It is never used in UI chrome, and never
below 28px, where it stops reading as a voice and starts reading as a font.
Money is always in mono with tabular figures, down to the ledger.

## Spacing — the macOS rhythm

Apple's macOS spacing values, because they are the best-tested model of
considered software available.

| Rule | Value | Token |
|---|---|---|
| Base grid | 4px | — |
| Page side margin | 20px → 32px | `px-gutter` |
| Section rhythm | 64px → 112px | `py-section` |
| Hero rhythm | 48px → 72px | `py-section-tight` |
| Compact control | 36px | `min-h-control` |
| Touch control | 44px | `min-h-control-touch` |

Use the tokens, not `px-6` / `py-16`. The rhythm is what makes the layout read
as considered; mixed paddings are the loudest tell of an unbuilt interface.

Controls follow the input device: a macOS control is 22–28pt tall because a
mouse is precise and a finger is not. `min-h-control` is the pointer case and
`[@media(pointer:coarse)]:min-h-control-touch` is the finger case.

## Focus

Every focusable element carries a 2px accent ring, offset 2px, defined once in
`app/globals.css`. It is a WCAG 2.2 AA requirement (SC 2.4.11), not a
polish item.

The old pattern — `outline-none focus:border-viridian` — removed the browser's
ring and replaced it with a 1px border colour change, which is half the area
SC 2.4.11 asks for. It has been replaced by `.focus-ring` (site) and
`.focus-ring-console` (console).

## Motion

- Sections arrive on scroll: 14px of travel, 520ms, one block per section.
- Hover transitions are 150ms.
- The reveal animation hides content by default, so it needs both escapes:
  `prefers-reduced-motion` and the `<noscript>` rule in `app/layout.tsx`.
- The header is a **material**: blurred and tinted, like a macOS window's
  chrome. `prefers-reduced-transparency` turns it into a solid bar.
- The mobile menu panel is **opaque**. A material belongs behind chrome, never
  behind body text — at 95% opacity a 62px headline still reads through it.

## Responsive

| Width | Behaviour |
|---|---|
| `< 640px` | one column, 20px gutter, 44px controls |
| `640–1024px` | one or two columns, growing gutter |
| `> 1024px` | full grids, 32px gutter, 36px controls |

Below `md`, DOM order is reading order. Never use `order-*` to rearrange
content visually — the keyboard order must match what the eye sees.

## Never

- A second accent colour.
- A shadow where a hairline belongs.
- A gradient outside `.brand-gradient`.
- `outline-none` without a focus replacement.
- A fixed pixel height on a text control.
- A section padding that is not one of the two section tokens.
- A claim on the site that cannot be checked against the codebase.
