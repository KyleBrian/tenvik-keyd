# Tenvik palette

One accent. Everything else earns its place by being quiet.

## The site (light) — `tailwind.config.ts` → `colors`

| Token | Value | Carries | Contrast |
|---|---|---|---|
| `bone` | `#EFF2EC` | page ground | — |
| `paper` | `#FBFCFA` | card, panel, header | — |
| `hair` | `#DCE0D6` | hairlines, borders | — |
| `ink` | `#121815` | headings, body | 15.9:1 on bone |
| `ink-muted` | `#4E5A52` | body copy, descriptions | 6.4:1 on bone |
| `ink-faint` | `#657066` | eyebrows, captions, labels | 4.6:1 on bone |
| `viridian` | `#1F6F5C` | the accent, primary action | 5.4:1 on paper |
| `viridian-dark` | `#17574A` | primary action hover | — |
| `viridian-light` | `#2E9E82` | accent on dark surfaces | 4.8:1 on `#131820` |
| `viridian-wash` | `#E8F1EC` | selected row, soft fill | — |
| `copper` | `#C4703F` | attention (fills, rules) | — |
| `copper-deep` | `#9E5228` | attention as **text** | 6.4:1 on paper |
| `copper-wash` | `#F7EFE7` | attention panel fill | — |

`bone` is **ledger stock, not cream** — a cool, faintly green paper. A warm
cream ground plus a serif plus a terracotta accent is the default SaaS answer,
and a default answer is not an identity.

## The console (themed) — `app/globals.css`

The console's ramps are the same four steps in both themes, but the *values*
differ. `bg-zinc-900` is the card surface whether the theme is light or dark.

| Step | Meaning | Light | Dark |
|---|---|---|---|
| `zinc-950` | page ground | `#EEF2EC` | `#0B0E12` |
| `zinc-900` | card / panel | `#FFFFFF` | `#131820` |
| `zinc-800` | hairline | `#D8DED2` | `#232B36` |
| `zinc-700` | stronger rule | `#C1C9BC` | `#47525F` |
| `zinc-600` | faint text | `#6F796E` (4.6:1) | `#5D6875` (**3.3:1**) |
| `zinc-500` | muted text | `#545F56` (7.0:1) | `#7A8797` (4.9:1) |
| `zinc-400` | secondary text | `#3C463E` (10.0:1) | `#8A97A6` (5.9:1) |
| `zinc-100` | headings | `#121815` | `#EEF2F5` |

`zinc-600` is **not** a body-text colour. In the dark theme it is 3.3:1 — it
passes only for eyebrows, axis labels and separators.

Accents on the console: `emerald-400` (viridian) 5.4:1 light / 4.8:1 dark ·
`amber-400` (copper) 6.4:1 light · `rose-400` (danger) 6.0:1 light.

## Chart palette

Five series, and the meaning is fixed across every chart:

1. `rgb(31 111 92)` viridian — the brand, always the first series
2. `rgb(196 112 63)` copper
3. `rgb(176 65 62)` rose — "this is going wrong" looks the same everywhere
4. `rgb(122 135 151)` slate
5. `rgb(47 111 158)` blue

Dark theme lifts every one of them; the order does not change.

## Rules

- **One accent.** Viridian carries words and the primary action. It is the only
  saturated colour on a page.
- **Copper means money is about to change hands** — dunning, throttle, a
  subscriber whose router is not wired yet. It is never decoration.
- **Rose means a state is wrong**, not that something is merely unusual.
- A gradient exists in exactly one place: `.brand-gradient`, on the one action
  a screen is asking for. A gradient on every panel turns the console into a
  toy.
- `text-white/75` on an image band is the only sanctioned translucent text,
  and only over a ≥70% ink scrim.

## Focus ring

`app/globals.css` defines the ring once:

```
--ring: viridian on the site, emerald-400 on the console
outline: 2px solid var(--ring); outline-offset: 2px;
```

Never remove it. A control with `outline-none` and no replacement is a WCAG
2.2 AA failure (2.4.11 Focus Appearance) and it removes the only cue a
keyboard or switch-control user has.
