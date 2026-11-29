# Session state — the marketing site redesign

**This file is the handover.** If you are picking this project up cold, read
this first. It says what the site is now, where the decisions live, and what
not to do.

---

## What this session did

The public marketing site was rebuilt on a dark, near-black ground in the
arrangement a good technical site uses: hairline structure, one luminous
accent, a giant wordmark behind a living visual, and a call to action in the
bottom-left of the first frame.

Seven things changed:

1. **A new theme layer** — `site.*` in `tailwind.config.ts` and a set of
   `.site-*` rules in `app/globals.css`. This is the single place the site's
   colours, surfaces and motion live.
2. **A new centrepiece** — `components/network-canvas.tsx`, a canvas-drawn
   bundle of fibre with light running along it.
3. **The landing page** — `app/page.tsx`, rewritten around the visual.
4. **The pages merged** — nine marketing pages are now five. `/about`,
   `/security` and `/integrations` were folded into `/platform` and `/docs`,
   and their URLs still work as permanent redirects.
5. **The photographs are gone** — every stock photo and every dashboard
   screenshot was removed from the site. They were decoration pretending to
   be evidence, and they were the reason the page looked like a template.
   The copy that replaced them says the same thing in fewer words.
6. **The typeface is Outfit** — a plain grotesk at its normal width. The
   site had a serif, then a condensed grotesque at 87.5% width; both were
   display treatments, and both made every headline look styled rather than
   written.
7. **The console stayed out of it** — the operator console and the customer
   portal keep their own surfaces. `bone`/`paper`/`ink` are untouched.

---

## Where the decisions live

| What | Where |
|---|---|
| Every colour on the site | `tailwind.config.ts` → `colors.site.*` |
| The grain, the column grid, the chips, the marquee | `app/globals.css` → the "marketing site's dark material" block |
| The kit — header, footer, buttons, cards, tables, outline list | `components/site.tsx` |
| What pages exist, and what the nav links to | `lib/site-content.ts` |
| Every route, including the console's | `lib/routes.ts` |
| The hero's motion | `components/network-canvas.tsx` |
| The one instrument on the page | `components/metric-ring.tsx` |

**To change the look of the whole site, change `colors.site` in
`tailwind.config.ts`.** No page owns a colour. If you find yourself writing
`#3BE0A4` in a component, that is a mistake — use `text-site-accent`.

---

## The site as it stands

| Page | What it is |
|---|---|
| `/` | The landing page. Wordmark behind, fibre bundle in the middle, CTA bottom-left. |
| `/platform` | The product. Five modules, the security model, the gaps, the boundaries. Absorbed `/about` and `/security`. |
| `/pricing` | Three plans, what is in them, what is not, the first day. |
| `/docs` | The quickstart and the MikroTik procedure in full. Absorbed `/integrations`. |
| `/contact` | The enquiry form. |
| `/login`, `/sign-up`, `/forgot-password`, `/reset-password` | Operator auth, in the site's theme. |
| not found | Themed, with the wordmark behind it. `app/not-found.tsx`. |

Redirects (permanent, in `next.config.ts`): `/about` → `/platform`,
`/security` → `/platform#security`, `/integrations` → `/docs#mikrotik`.

---

## The rules this work followed

1. **One place per decision.** Colours in Tailwind. Structure in the kit.
   Routes in the registry. Content in the page.
2. **Hairlines, not shadows.** A rule is a 1px border. On the dark ground a
   drop shadow is invisible anyway; the site's shadows are glows.
3. **The accent is spent.** One accent, used where something happens: the
   primary button, a chip, a figure that matters. Never decoration.
4. **Motion is a preference.** Every animation is behind
   `prefers-reduced-motion`. The canvas draws one static frame instead of
   animating, and stops entirely when it scrolls out of view.
5. **Content is never hidden by an animation.** The reveal has a `<noscript>`
   escape in the root layout, and it fails open.
6. **Real claims only.** The journal on the landing page is computed from the
   demo month's postings. The ring says 100% because the database refuses an
   unbalanced entry. No invented testimonials, no invented customers.
7. **No photographs.** A picture of the product is worth having on the
   platform page, where a reader is deciding whether to look, and worth
   nothing on the home page, where they are deciding whether to stay.
8. **Plain words.** No marketing filler. Short sentences. The original
   project's copy was already good — the job was to stop adding to it.

---

## How to work on this

```bash
npm install                   # or pnpm install
npm run dev                   # http://localhost:3000
npm run typecheck             # tsc --noEmit
npm run lint                  # eslint, zero warnings allowed
npm run build                 # prisma generate && next build
```

There is no test suite in this build — the `*.test.ts` files and the vitest
dependency were removed deliberately, so `npm test` is not a command.

### node_modules belongs in the workspace

Everything outside `/workspace` is wiped between sessions — including
`/opt`, `/tmp` and the global npm prefix. A `node_modules` symlinked to
`/opt` therefore disappears, and the install has to be done again.

So: **`node_modules` is a real directory in the project**, and the install
writes it. The workspace is a network mount and is roughly a hundred times
slower than local disk for the many small files an install writes, so an
install takes a while. Put the package store in the workspace too, so it
survives:

```bash
npm install --prefer-offline
# or, with pnpm:
pnpm install --store-dir /workspace/.pnpm-store
```

`pnpm` fetches more slowly than `npm` here — about seven packages a minute
against npm's full speed — so `npm install` is the faster door.

### Do not rebuild the project

The build is done. There is no project to re-scaffold, and no reason to run
`create-next-app` again. To see a change:

1. Edit the file.
2. If the change is in a component or a page, the dev server picks it up.
3. If the change is in `tailwind.config.ts` or `app/globals.css`, restart
   the dev server — the stylesheet is not watched for config changes.
4. If the change is in `lib/routes.ts`, restart too, because the middleware
   reads the registry at module load.

**If a change touches a file, touch the files it touches.** Changing a
token in `tailwind.config.ts` changes every page. Changing the kit changes
every page that uses the kit. Check the blast radius before you finish.

### Do not run the dev server and the production build at the same time

They both write `.next`, and the build will clobber the dev server's
manifests: the dev server starts returning 500s and the build fails with
`Invariant: no direct app page entry found for /_not-found`. Stop the dev
server, `rm -rf .next`, and build.

### If something breaks

- `npm run typecheck` — catches the props and imports.
- `npm run lint` — the lint config allows zero warnings.
- The route registry in `lib/routes.ts` is the source of truth for the
  middleware and the sitemap. A page that exists but is not registered is a
  page the middleware does not protect.

---

## What is still open

- The portal (`/portal/*`) and the customer hotspot page are deliberately
  left on the light surfaces. They are product surfaces for a different
  audience, and changing them was not the brief.
- `components/visuals.tsx` still draws the console in the console palette.
  It is not used by the marketing pages at the moment — the site has no
  photographs at all — but it is the right drawing if a product visual is
  ever needed.
- The `site-grain` overlay and the column grid are CSS-only; they cost
  nothing and are the reason the dark ground does not look flat.
