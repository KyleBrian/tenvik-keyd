# Tenvik component recipes

The kit already exists in `components/site.tsx` (site), `components/ui.tsx`
(console and portal), and `components/ui/` (console primitives). **Reach for
one of these before writing a new one.** A new component is a last resort; a
fourth button variant is a defect.

## Site primitives — `components/site.tsx`

| Component | What it is | Notes |
|---|---|---|
| `SiteShell` | header + main + footer | every marketing page opens with it |
| `SiteHeader` | sticky header | `bg-bone/85 backdrop-blur-md` — a material, not a solid bar |
| `Section` | a page section | takes `eyebrow`, `title`, `lead`; wraps children in one `Reveal` |
| `PageHero` | inner-page hero | `title`, `lead`, and an optional index of the page |
| `SiteButton` | button | `primary` / `secondary` / `ghost`; one accent, one hover, 150ms |
| `FeatureCard` | a card | hairline and no shadow |
| `Callout` | a copper callout | for a limit, a caveat, a failure mode |
| `Figure` | a framed artefact | only real screenshots, diagrams or true numbers |
| `FactTable` | a table of facts | hairline rows, no zebra, no vertical rules |
| `ProofStat` | a number + its label | the number must be checkable |
| `Code` | inline code | mono, on `bone` |
| `ClosingCta` | the closing call | repeated at the end of every marketing page |
| `Eyebrow` | the section label | 11px mono, uppercase, tracked — the connective tissue |
| `TenvikMark` | the logo | the shipped artwork, not an approximation |

## Console primitives — `components/ui.tsx`, `components/ui/`

`Panel`, `Button`, `Input`, `Select`, `Textarea`, `Table`, `Badge`, `Dialog`,
`Tabs`, `Tooltip`, `StatCard`, `EmptyState`, `Toolbar`. The console's
`Button` already carries a `focus-visible` ring — copy that behaviour, do not
rebuild it.

## Recipes

### A panel

```tsx
<div className="panel p-6">            // site
<div className="console-panel p-5">    // console
```

### A primary action

One accent, one hover, 150ms. Never a second gradient.

```tsx
<SiteButton href="/sign-up">Create an account</SiteButton>
```

### An attention note

```tsx
<Callout title="Voucher expiry">A voucher is valid for 30 days...</Callout>
```

### A stat

```tsx
<ProofStat value="1,284" label="Active subscribers" detail="Across 3 sites" />
```

### A form field

The label sits above, the input below, the hint below that. One accent — the
focus ring — and nothing else coloured.

```tsx
<label className="block">
  <span className="eyebrow block">Organisation</span>
  <input
    className="mt-2.5 h-control w-full rounded-xl border border-hair bg-paper px-4 text-[15px] text-ink focus-ring transition-colors duration-150 placeholder:text-ink-faint focus:border-viridian [@media(pointer:coarse)]:h-control-touch"
    placeholder="Example Broadband Ltd"
  />
</label>
```

The global `:focus-visible` rule in `app/globals.css` supplies the ring for
keyboard users; `focus:border-viridian` handles the pointer affordance. Both
are needed, and neither replaces the other.

A textarea keeps its padding and is never given a fixed height — it has to
grow, and it has to be resizable.

## Materials

The header is a **material**: `bg-bone/85 backdrop-blur-md`, a blurred tinted
strip that the page scrolls under, which is how macOS separates a window's
chrome from its content. It carries navigation, not paragraphs, so the
translucency is safe. `prefers-reduced-transparency` turns it into a solid
bar.

**The mobile menu panel is OPAQUE.** Apple's HIG allows a blurred material
behind a popover that carries significant text — but it depends on a
luminosity adjustment that keeps the text legible, and the web has no
equivalent. At 95% opacity a 62px headline still reads straight through the
menu. Use `bg-paper` with a shadow and a hairline.

The rule: **a material belongs behind chrome, never behind body text.**

## Motion

- Site sections arrive on scroll: `Reveal`, 14px of travel, 520ms.
- The base rule hides content, so **every** reveal needs an escape:
  `prefers-reduced-motion` and the `<noscript>` rule in `app/layout.tsx`.
- Hover transitions are 150ms. Anything longer on a marketing page is sluggish.
- The attention dot on the dashboard pulses; it is the one thing allowed to
  move on its own.

## Never

- Never a second accent colour.
- Never a shadow where a hairline belongs.
- Never a `bg-gradient` outside `.brand-gradient`.
- Never `outline-none` without a focus replacement.
- Never a fixed pixel height on a text control — use `h-control` /
  `h-control-touch`.
- Never a section padding that is not one of the two section tokens.
- Never a claim on the site that cannot be checked against the codebase.
