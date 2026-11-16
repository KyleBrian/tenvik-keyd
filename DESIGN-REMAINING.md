# What remains — design & skills, 16 Nov 2026

Everything below is **unfinished or unverified**. Nothing here is broken; it
is the work that has not been done yet. Read this before starting.

## 1. Needs a human decision

### The sign-up form got shorter
The account form fields moved from `py-3` (≈48px) to `h-control` (36px) on
pointer devices, and to 44px on touch. This is the macOS rhythm in the
tenvik-brand skill, but sign-up is the primary conversion form on the site.
**Look at it at 1440×900 and decide.** If it reads cramped, change `h-control`
to `h-control-touch` in `app/sign-up/page.tsx` — the same token, one value.

The change is on these fields: `app/sign-up/page.tsx`, `app/login/page.tsx`
(via `components/operator-signin.tsx`), `app/forgot-password/page.tsx`,
`app/reset-password/page.tsx`, `app/portal/login/page.tsx`,
`app/operator/onboarding/page.tsx`, `components/clerk-widgets.tsx`.

### The Enterprise tier
Both design evals proposed adding a fourth, quoted pricing tier to the
landing page and `/pricing`. It was **not** implemented — it was the eval
prompt, not a request. The blocker is commercial, not technical: the copy
("a named engineer and a direct line to them", "quoted against your actual
usage") has to be written and approved by whoever owns pricing, and adding a
per-subscriber tier falsifies the current "No per-subscriber fee" line in the
landing page metadata and in the hero.

## 2. Not verified

| Item | What was checked | What was not |
|---|---|---|
| `prefers-reduced-transparency` | The CSS rule exists in `app/globals.css` | Never rendered — Chromium does not emulate this setting, so the fallback has never been seen |
| `prefers-reduced-motion` | The rule already existed and is unchanged | Not re-rendered this session |
| The console and customer portal | Focus rings applied; the `zinc`/`emerald` theme untouched | Never opened in a browser this session — the console was not rendered at all |
| Marketing pages beyond the landing page | Tokens applied to `about`, `platform`, `account`, `sign-up`, `login`, `forgot-password`, `reset-password`, `portal/login`, `hotspot`, `operator/onboarding` | None of them was screenshotted. Only the landing page and the mobile menu were visually reviewed |
| Reduced-motion + `prefers-contrast` | — | Never checked |
| Dark theme | The `.dark` block is unchanged apart from `--c-ring` | Never rendered in the browser this session |

## 3. Not done at all

### No Flutter app exists
Twelve Dart/Flutter skills are installed (`flutter-design-system`,
`flutter-idiomatic-flutter`, `flutter-widgets`, `flutter-testing`,
`flutter-performance`, `flutter-localization`, `flutter-navigation`,
`flutter-security`, plus the Dart team's `dart-*` set). **There is no Flutter
code in this repository.** The skills are staged for a future mobile client;
nothing has been applied. The first job would be deciding what the app is —
a subscriber self-service app, an operator field app for technicians, or a
shared white-label shell — because the two useful directions need different
design systems.

### No presentation was produced
`superdesign` and `theme-factory` are installed for decks and documents. No
deck was built. The `tenvik-brand` skill and `DESIGN.md` are the inputs a
deck would be styled from.

### The UX/UI kit runs in guidance-only mode
`design-tokens`, `a11y-audit`, `design-review` and `design-doctrine` come
from `plugin87/ux-ui-agent-skills`. Copied on their own they give guidance but
**no verdicts** — the gates need the full kit:
`npx ux-ui-agent-skills@3.1.0 init`. Only worth doing if the audit workflow
is wanted.

### `oil-ui` and `superdesign` have optional dependencies
`oil-ui`'s style-comparison generator needs Python 3.10+ and a browser;
`superdesign` drives an external canvas service. Both need a look before
relying on them in a CI loop.

## 4. Verification that was never run

- `pnpm test` — the Vitest suite (unit + API route tests) was **not run** in
  this session. `pnpm typecheck`, `pnpm lint` and `pnpm build` all passed.
- `pnpm gate` / the deployment gate, which needs Docker and a database.
- The live RADIUS and RouterOS verifiers (`verify:radius`, `verify:routeros`)
  need real hardware.
- `db:setup` / `db:verify` need a Postgres instance.

Nothing in this session touched billing, the ledger, provisioning or the API,
so the suite should be unaffected — but "should be" is not "has been".

## 5. Skill library location

The 35 skills live in `/workspace/.skills/` (synced to the agent account) and
the project-local one is mirrored at `tenvik/.skills/tenvik-brand/`. The
third-party skills were **not** vendored into the product repository, to avoid
shipping MIT/Apache code and its attribution obligations inside an app repo.
If the team wants them in-repo, they can be copied with their `LICENSE` files
— each installed skill kept its licence.

## 6. Suggested order, if work continues

1. Look at the sign-up form at 1440×900 and settle the field height.
2. Render and read the console once — it has never been opened this session.
3. Screenshot the remaining marketing pages; the landing page is the only one
   visually reviewed.
4. Decide what the Flutter client is, then use `flutter-design-system` to
   build the token layer from `DESIGN.md` rather than from scratch.
5. Run `pnpm test` before any of the above.
