/**
 * The navigation check.
 *
 * The console is a shell: a fixed rail on the left and a scrolling
 * column on the right. Two things must hold, and neither is obvious from
 * the markup:
 *
 *   1. Scrolling the CONTENT must not move the SIDEBAR. The rail is
 *      `sticky`, but "sticky" only works if nothing above it in the
 *      layout is taller than the viewport — and the shell's own wrapper
 *      is the thing that has to allow it.
 *   2. On a screen too narrow for the rail, the content must still have
 *      the whole width, and the navigation must still be reachable.
 *
 * So this shoots each width at the TOP of the page and again after
 * scrolling the content to the bottom. If the rail has moved, the two
 * shots disagree on where the brand block is.
 *
 *   node scripts/check-navigation.mjs
 */

import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const BASE = process.env.CONSOLE_URL ?? "http://127.0.0.1:3100";
const OUT = "artifacts/navigation";
const EMAIL = process.env.CONSOLE_EMAIL ?? "operator@riverside.co.ke";
const PASSWORD = process.env.CONSOLE_PASSWORD ?? "Tenvik#2026";

const WIDTHS = [
  { label: "mobile-390", width: 390, height: 844 },
  { label: "tablet-768", width: 768, height: 1024 },
  { label: "laptop-1024", width: 1024, height: 768 },
  { label: "desktop-1440", width: 1440, height: 900 },
];

const PAGE = "/dashboard/subscribers";

mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: "/usr/local/bin/chromium",
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});

let problems = 0;

for (const size of WIDTHS) {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
  });

  const response = await context.request.post(`${BASE}/api/auth/login`, {
    form: { email: EMAIL, password: PASSWORD },
    maxRedirects: 0,
  });
  if (![302, 303, 200].includes(response.status())) {
    console.warn(`  sign-in returned ${response.status()}`);
  }

  const page = await context.newPage();
  await page.goto(`${BASE}${PAGE}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);

  // The rail, and where its brand block sits on screen.
  const rail = page.locator("aside").first();
  const hasRail = (await rail.count()) > 0 && (await rail.isVisible());

  const brandBefore = hasRail
    ? await rail.locator("text=Riverside Broadband").first().boundingBox()
    : null;

  await page.screenshot({ path: `${OUT}/${size.label}-top.png` });

  // Scroll the CONTENT. The window is what scrolls, so that is what the
  // operator does.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(600);

  await page.screenshot({ path: `${OUT}/${size.label}-scrolled.png` });

  const brandAfter = hasRail
    ? await rail.locator("text=Riverside Broadband").first().boundingBox()
    : null;

  // Does anything overflow sideways?
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );

  // Is the drawer reachable when there is no rail?
  const drawerButton = page.locator('button[aria-label="Open navigation"]');
  const drawerReachable =
    (await drawerButton.count()) > 0 && (await drawerButton.first().isVisible());

  const railMoved =
    brandBefore && brandAfter ? Math.abs(brandBefore.y - brandAfter.y) > 2 : false;

  const verdict = [];
  if (railMoved) verdict.push("RAIL MOVED WITH THE CONTENT");
  if (overflow > 1) verdict.push(`HORIZONTAL OVERFLOW ${overflow}px`);
  if (!hasRail && !drawerReachable) verdict.push("NO RAIL AND NO DRAWER");

  if (verdict.length) problems++;

  console.log(
    `  ${size.label.padEnd(12)} rail=${hasRail ? "yes" : "no "} ` +
      `drawer=${drawerReachable ? "yes" : "no "} ` +
      `overflow=${overflow}px ` +
      (verdict.length ? `-> ${verdict.join("; ")}` : "-> ok"),
  );

  await context.close();
}

await browser.close();
console.log(problems ? `\n${problems} width(s) with a problem.` : "\nAll widths ok.");
