#!/usr/bin/env node
/**
 * Screenshots of the pages that matter.
 *
 * The pages are judged by looking at them, not by reading their markup —
 * every real problem in this project has been invisible in the source and
 * obvious in a picture.
 */
const { chromium } = require("/usr/local/lib/node_modules/playwright");
const fs = require("node:fs");
const path = require("node:path");

const BASE = process.env.SHOT_BASE ?? "http://127.0.0.1:3000";
const OUT = process.env.SHOT_OUT ?? "/workspace/output/shots";
const TENANT = process.env.SHOT_TENANT ?? "demo-isp";

const DESKTOP = { width: 1440, height: 1000 };
const PHONE = { width: 390, height: 844 };

/**
 * Scroll the whole page so the lazy images load.
 *
 * A full-page screenshot does not scroll, so `loading="lazy"` images below
 * the fold are still empty when the picture is taken. That is a artefact
 * of the camera, not of the page — but a grey band where a photograph
 * should be makes the page look broken, so the page is walked first and the
 * images are given a moment to arrive.
 */
async function settle(page) {
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      let y = 0;
      const step = () => {
        y += window.innerHeight;
        window.scrollTo(0, y);
        if (y < document.body.scrollHeight) {
          setTimeout(step, 120);
        } else {
          window.scrollTo(0, 0);
          setTimeout(resolve, 400);
        }
      };
      step();
    });
    const images = [...document.images];
    await Promise.all(
      images.map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise((resolve) => {
              img.addEventListener("load", resolve, { once: true });
              img.addEventListener("error", resolve, { once: true });
            }),
      ),
    );
  });
}

/**
 * Go to a page — and go again if the server restarted underneath.
 *
 * The dev server restarts itself when its heap fills up, and it does it in
 * the middle of a run: the browser sees a refused connection for a few
 * seconds while the new process boots. One retry turns a failed run into
 * a pause, which matters because the shots are how this project is
 * reviewed.
 */
async function visit(page, pathname, options = {}) {
  let lastError;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await page.goto(`${BASE}${pathname}`, {
        waitUntil: "networkidle",
        timeout: 60000,
        ...options,
      });
    } catch (error) {
      lastError = error;
      const text = String(error);
      if (!text.includes("ERR_CONNECTION_REFUSED")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 4000));
    }
  }
  throw lastError;
}

async function shoot(page, name, options = {}) {
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, `${name}.png`);
  if (options.fullPage) await settle(page);
  await page.screenshot({ path: file, fullPage: options.fullPage ?? false });
  console.log("shot:", file);
}

(async () => {
  const browser = await chromium.launch({
    executablePath:
      "/root/.cache/ms-playwright/chromium-1243/chrome-linux/chrome",
    args: ["--no-sandbox"],
  });

  const context = await browser.newContext({
    viewport: DESKTOP,
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();

  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(String(error)));

  // ---- the marketing site ----
  for (const [pathname, name] of [
    ["/", "site-home"],
    ["/pricing", "site-pricing"],
    ["/integrations", "site-integrations"],
    ["/docs", "site-quickstart"],
  ]) {
    const response = await visit(page, pathname);
    console.log(pathname, "->", response?.status());
    await page.waitForTimeout(400);
    await shoot(page, name);
    await shoot(page, `${name}-full`, { fullPage: true });
  }

  // ---- the hotspot portal, on a phone ----
  const phoneContext = await browser.newContext({
    viewport: PHONE,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const phone = await phoneContext.newPage();
  phone.on("pageerror", (error) => errors.push(String(error)));

  const portal = await visit(phone, `/hotspot/${TENANT}`);
  console.log("/hotspot ->", portal?.status());
  await phone.waitForTimeout(400);
  await shoot(phone, "portal-choose", { fullPage: true });

  // The voucher path.
  await phone.getByText("I have a code").click();
  await phone.waitForTimeout(400);
  await shoot(phone, "portal-code");

  // The buy path.
  await visit(phone, `/hotspot/${TENANT}`);
  await phone.getByText("Buy internet").click();
  await phone.waitForTimeout(400);
  await shoot(phone, "portal-buy", { fullPage: true });

  // The restore path.
  await visit(phone, `/hotspot/${TENANT}`);
  await phone.getByText("I paid before").click();
  await phone.waitForTimeout(400);
  await shoot(phone, "portal-restore");

  await phoneContext.close();

  // ---- the console ----
  const login = await visit(page, "/login");
  console.log("/login ->", login?.status());
  await shoot(page, "console-login");

  // Sign in, and sign in again if the server restarted under the click.
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await page.fill('input[name="email"]', "admin@demo.co.ke");
      await page.fill('input[name="password"]', "demo1234");
      await Promise.all([
        page.waitForLoadState("networkidle"),
        page.click('button[type="submit"]'),
      ]);
      break;
    } catch (error) {
      if (!String(error).includes("ERR_CONNECTION_REFUSED")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 4000));
      await visit(page, "/login");
    }
  }
  console.log("after login ->", page.url());
  if (!page.url().includes("/dashboard")) {
    throw new Error(`the demo login did not get through — ${page.url()}`);
  }

  for (const [pathname, name] of [
    ["/dashboard", "console-dashboard"],
    ["/dashboard/network", "console-network"],
    ["/dashboard/hotspot", "console-hotspot"],
    ["/dashboard/subscribers/new", "console-subscriber-new"],
    ["/dashboard/vouchers", "console-vouchers"],
  ]) {
    const response = await visit(page, pathname);
    console.log(pathname, "->", response?.status());
    await page.waitForTimeout(500);
    await shoot(page, name, { fullPage: true });
  }

  console.log("\nconsole errors:", errors.length ? errors : "none");

  await browser.close();
})().catch((error) => {
  console.error("FAILED", error);
  process.exit(1);
});
