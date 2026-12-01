#!/usr/bin/env node
/**
 * The README's pictures.
 *
 * `shoot-console.mjs` shoots the console at two widths so the visual
 * check can see a layout break. This shoots the product for somebody who
 * has never seen it: the marketing site, the console, the platform area
 * and the account area, at the width a GitHub README is read at.
 *
 * The console pages need a session, so the script signs in once through
 * the API and reuses the cookie for every shot — the same way
 * `shoot-console.mjs` does it, and for the same reason: the sign-in form
 * is not the only thing on the login page, so a click on the wrong button
 * silently produces a gallery of sign-in screens.
 *
 *   node scripts/shoot-readme.mjs
 */

import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const BASE = process.env.CONSOLE_URL ?? "http://127.0.0.1:3100";
const OUT = process.env.SHOT_OUT ?? "artifacts/readme";

const EMAIL = process.env.CONSOLE_EMAIL;
const PASSWORD = process.env.CONSOLE_PASSWORD;
if (!EMAIL || !PASSWORD) {
  throw new Error("Set CONSOLE_EMAIL and CONSOLE_PASSWORD for an existing local test account.");
}

/**
 * What to shoot, and where it goes.
 *
 * `auth` says whether the shot needs the console session. The marketing
 * pages and the invitation page are public, and the rest are not.
 */
const ORGANISATION_SLUG = process.env.ORGANISATION_SLUG;

const SHOTS = [
  { name: "01-platform", path: "/platform", width: 1600 },
  { name: "02-console-dashboard", path: "/dashboard", auth: true, width: 1600 },
  { name: "03-console-subscribers", path: "/dashboard/subscribers", auth: true, width: 1600 },
  { name: "04-console-billing", path: "/dashboard/invoices", auth: true, width: 1600 },
  { name: "05-console-plans", path: "/dashboard/plans", auth: true, width: 1600 },
  { name: "06-console-network", path: "/dashboard/network", auth: true, width: 1600 },
  { name: "07-console-sites", path: "/dashboard/sites", auth: true, width: 1600 },
  { name: "08-console-tickets", path: "/dashboard/tickets", auth: true, width: 1600 },
  { name: "09-console-vouchers", path: "/dashboard/vouchers", auth: true, width: 1600 },
  { name: "10-organisations", path: "/organisations", auth: true, width: 1600 },
  { name: "12-account", path: "/account", auth: true, width: 1600 },
  { name: "13-portal", path: "/portal/login", width: 1600 },
  { name: "14-pricing", path: "/pricing", width: 1600 },
];
if (ORGANISATION_SLUG) {
  SHOTS.push({ name: "11-members", path: `/organisations/${encodeURIComponent(ORGANISATION_SLUG)}/members`, auth: true, width: 1600 });
}

mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: "/usr/local/bin/chromium",
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});

/**
 * One context per session.
 *
 * The console session and the public pages are different sessions, and a
 * public shot taken while signed in would show the header's signed-in
 * state — which is not what the picture is meant to show.
 */
async function shoot(auth) {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 1,
  });

  if (auth) {
    const response = await context.request.post(`${BASE}/api/auth/login`, {
      form: { email: EMAIL, password: PASSWORD },
      maxRedirects: 0,
    });
    if (![302, 303, 200].includes(response.status())) {
      console.warn(
        `  sign-in returned ${response.status()} — the console shots may be the login page`,
      );
    }
  }

  for (const shot of SHOTS.filter((s) => Boolean(s.auth) === auth)) {
    const page = await context.newPage();
    await page.setViewportSize({ width: shot.width, height: 1000 });

    const response = await page.goto(`${BASE}${shot.path}`, {
      waitUntil: "networkidle",
    });
    await page.waitForTimeout(600);

    const status = response?.status() ?? 0;
    await page.screenshot({
      path: `${OUT}/${shot.name}.png`,
      fullPage: true,
    });

    console.log(`  ${status} ${shot.name}  ${shot.path}`);
    await page.close();
  }

  await context.close();
}

console.log(`\nshooting into ${OUT}\n`);
await shoot(false);
await shoot(true);

await browser.close();
console.log("\ndone");
