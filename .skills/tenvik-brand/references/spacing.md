# Tenvik spacing — the macOS rhythm

The site follows Apple's macOS spacing model, because macOS windows are the
reference for "considered desktop software" and because the rhythm is what
makes a layout read as deliberate rather than assembled.

## The model

| Rule | Value | Why |
|---|---|---|
| Base grid | 4px | every value is a multiple |
| Window margin | 20px | the outer gutter of the page |
| Related controls | 8px | a label and its input, a button and its icon |
| Groups | 20px | between separate things |
| Compact control | 36px | macOS controls are 22–28pt; a mouse is precise |
| Touch control | 44px | a finger is not |

## The named tokens

Defined in `tailwind.config.ts` → `theme.extend.spacing`. Use these instead of
raw padding utilities whenever the value is one of them.

| Token | Value | Use |
|---|---|---|
| `gutter` | `clamp(1.25rem, 3.5vw, 2rem)` | page side margin — 20px on a phone, 32px on a desktop |
| `section` | `clamp(4rem, 7vw, 7rem)` | vertical rhythm of a full section — 64px → 112px |
| `section-tight` | `clamp(3rem, 5vw, 4.5rem)` | hero block above the fold — 48px → 72px |
| `control` | `2.25rem` (36px) | button and input height on pointer devices |
| `control-touch` | `2.75rem` (44px) | button and input height on touch devices |

`section` is fluid on purpose: a fixed 112px reads as luxurious on a 1440px
screen and as a waste on a phone. `clamp()` gives both ends of the range from
one token.

## Applying it

**Page container.** Every full-width section:

```tsx
<div className="mx-auto max-w-site px-gutter">
```

**A section.** Vertical rhythm comes from one of the two section tokens, and
never from a per-page `py-16 md:py-20`:

```tsx
<section className="py-section">
```

**A hero.** A hero block is tighter than a section because the reader has not
scrolled yet:

```tsx
<div className="mx-auto max-w-site px-gutter pb-section-tight pt-section">
```

**A card.** 24px (`p-6`) is the standard interior. 28px (`p-7`) is for a card
that carries a heading and a paragraph and nothing else.

**Controls.**

```tsx
// pointer
"h-control px-5"
// touch
"h-control-touch px-5"
```

## The rules that matter

- **One rhythm per axis.** Every section on a page uses the same vertical
  token. Two different section paddings on one page is the loudest tell of an
  unbuilt interface.
- **The gutter grows with the window.** 20px on a phone leaves the content
  readable; 32px on a desktop gives the page the air a Mac window has. One
  token does both.
- **Grouping beats spacing.** 20px between groups and 8px within a group tells
  the eye what belongs together. A uniform 16px everywhere tells it nothing.
- **Never shrink type to fit a layout.** A heading that does not fit gets a
  shorter line, a wider measure, or a smaller `ch` cap — not smaller type.

## Responsive behaviour

| Breakpoint | Behaviour |
|---|---|
| `< 640px` | one column; `section` = 64px; controls 44px |
| `640–768px` | one column, wider gutter |
| `768–1024px` | two-column grids collapse to one; three-column grids to two |
| `> 1024px` | full grids; `section` = 112px; controls 36px |

Below `md`, the order of the DOM is the order of reading. Never use `order-*`
to reorder content visually — the keyboard and screen-reader order must match
what the eye sees.
