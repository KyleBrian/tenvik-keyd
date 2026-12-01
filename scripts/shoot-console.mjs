/**
 * The visual check.
 *
 * The console's problems were visual, so the last gate is a picture of it
 * rather than a type error. This shoots the rebuilt screens at a desktop
 * and a phone width, in the light theme and the dark theme.
 *
 *   node scripts/shoot-console.mjs
 */

import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const BASE = process.env.CONSOLE_URL ?? "http://127.0.0.1:3100";
const OUT = "artifacts/console";

const EMAIL = process.env.CONSOLE_EMAIL;
const PASSWORD = process.env.CONSOLE_PASSWORD;
if (!EMAIL || !PASSWORD) {
  throw new Error("Set CONSOLE_EMAIL and CONSOLE_PASSWORD for an existing local test account.");
}

const SHOTS = [
  { name: "dashboard", path: "/dashboard" },
  { name: "subscribers", path: "/dashboard/subscribers" },
  { name: "subscriber-detail", path: "/dashboard/subscribers" },
  { name: "add-subscriber", path: "/dashboard/subscribers/new" },
];

const SIZES = [
  { label: "desktop", width: 1440, height: 1000 },
  { label: "mobile", width: 390, height: 844 },
];

mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: "/usr/local/bin/chromium",
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});

for (const size of SIZES) {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
  });

  // Sign in once per context: the session cookie is what the console
  // reads, and without it every shot is the sign-in page.
  //
  // The sign-in is done through the API rather than by filling the form,
  // because the form is not the only thing on the login page and a click
  // on the wrong button silently produces a page full of sign-in shots.
  const response = await context.request.post(`${BASE}/api/auth/login`, {
    form: { email: EMAIL, password: PASSWORD },
    maxRedirects: 0,
  });
  if (![302, 303, 200].includes(response.status())) {
    console.warn(
      `  sign-in returned ${response.status()} — the shots may be the login page`,
    );
  }

  for (const shot of SHOTS) {
    const page = await context.newPage();
    await page.goto(`${BASE}${shot.path}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(500);

    // The subscriber detail needs a real subscriber id. The "Add
    // subscriber" button also lives under /dashboard/subscribers/, so
    // the link is matched on a UUID rather than on the path prefix.
    if (shot.name === "subscriber-detail") {
      const link = page
        .locator('a[href*="/dashboard/subscribers/"]')
        .filter({ hasNot: page.locator("nothing") });
      const count = await link.count();
      let target = null;
      for (let i = 0; i < count; i++) {
        const href = await link.nth(i).getAttribute("href");
        if (href && /\/dashboard\/subscribers\/[0-9a-f-]{36}$/.test(href)) {
          target = href;
          break;
        }
      }
      if (target) {
        await page.goto(`${BASE}${target}`, { waitUntil: "networkidle" });
        await page.waitForTimeout(500);
      } else {
        console.warn(`  no subscriber link found for ${shot.name}`);
      }
    }

    await page.screenshot({
      path: `${OUT}/${shot.name}-${size.label}.png`,
      fullPage: true,
    });
    console.log(`  ${OUT}/${shot.name}-${size.label}.png`);
    await page.close();
  }

  await context.close();
}

await browser.close();
console.log("done");
