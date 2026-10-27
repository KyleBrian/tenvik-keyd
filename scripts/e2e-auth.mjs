import { chromium } from '/usr/local/lib/node_modules/playwright/index.mjs';
import { readFileSync } from 'node:fs';

const B = process.env.E2E_BASE_URL ?? 'http://localhost:3143';
const LOG = process.env.E2E_SERVER_LOG ?? '/tmp/n3143.log';
const stamp = Date.now();
const EMAIL = `eve${stamp}@e2e.co.ke`;
const PASSWORD = 'supersecret123';
const NEW_PASSWORD = 'newsecret456';
const SLUG = `e2e-test-isp-${stamp}`;

const browser = await chromium.launch({
  executablePath: '/root/.cache/ms-playwright/chromium-1243/chrome-linux/chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });

const fail = [];
const check = (ok, label) => {
  console.log('  ' + (ok ? 'PASS  ' : 'FAIL  ') + label);
  if (!ok) fail.push(label);
};
const note = (m) => console.log('        ' + m);

/** Click a submit button and wait for the browser to land somewhere. */
async function submit(expected, timeout = 90000) {
  const before = page.url();
  await Promise.all([
    page
      .waitForURL((url) => url.href !== before, { timeout })
      .catch(() => {}),
    page.click('button[type="submit"]'),
  ]);
  await page.waitForTimeout(600);
  if (expected && !expected.test(page.url())) {
    note('  expected ' + expected + ' but landed on ' + page.url().replace(B, ''));
  }
}

async function bodyText() {
  return ((await page.textContent('body').catch(() => '')) || '').replace(
    /\s+/g,
    ' ',
  );
}

// ---------------------------------------------------------------- 1. SIGN UP
await page.goto(B + '/sign-up', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.fill('input[name="organisation"]', 'E2E Test ISP ' + stamp);
await page.fill('input[name="yourName"]', 'Eve E2E');
await page.fill('input[name="email"]', EMAIL);
await page.fill('input[name="subscriberCount"]', '750');
await page.fill('input[name="password"]', PASSWORD);
await submit(/\/dashboard/);
check(page.url().includes('/dashboard'), 'signup lands in the console (' + page.url().replace(B, '') + ')');
check((await bodyText()).match(/Sign out/i) !== null, 'console shows a signed-in shell');

const plans = await page.goto(B + '/dashboard/plans', { waitUntil: 'domcontentloaded', timeout: 90000 }).then(() => bodyText());
check(/Home 5 Mbps|Home 10 Mbps|Business 20 Mbps|Hotspot Daily/i.test(plans), 'starter plans exist for the new tenant');

// ---------------------------------------------------------------- 2. SIGN OUT
await page.goto(B + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
const signOut = await page.$('form[action="/api/auth/logout"] button');
check(Boolean(signOut), 'the console offers a sign-out control');
if (signOut) {
  await Promise.all([
    page.waitForURL(/\/login/, { timeout: 90000 }).catch(() => {}),
    signOut.click(),
  ]);
  await page.waitForTimeout(800);
}
await page.goto(B + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
check(page.url().includes('/login'), 'after sign-out the console is closed (' + page.url().replace(B, '') + ')');

// ---------------------------------------------------------------- 3. SIGN IN
await page.goto(B + '/login', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.fill('input[name="email"]', EMAIL);
await page.fill('input[name="password"]', PASSWORD);
await submit(/\/dashboard|\/login/);
if (!page.url().includes('/dashboard')) note('sign-in said: ' + (await bodyText()).slice(0, 200));
check(page.url().includes('/dashboard'), 'sign in with the new account works');

// ------------------------------------------------- 4. FORGOT PASSWORD
await page.goto(B + '/forgot-password', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.fill('input[name="tenantSlug"]', SLUG);
await page.fill('input[name="email"]', EMAIL);
await submit(/forgot-password/);
check(/if that account exists/i.test(await bodyText()), 'forgot-password answers for an existing account');

await page.goto(B + '/forgot-password', { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.fill('input[name="tenantSlug"]', SLUG);
await page.fill('input[name="email"]', `nobody${stamp}@nowhere.co.ke`);
await submit(/forgot-password/);
check(/if that account exists/i.test(await bodyText()), 'forgot-password answers IDENTICALLY for an unknown account (no enumeration)');

// ------------------------------------------------- 5. RESET PASSWORD
const log = readFileSync(LOG, 'utf8');
const links = [...log.matchAll(/development reset link: (\S+)/g)];
const link = links[links.length - 1]?.[1];
check(Boolean(link), 'a reset link was issued');

if (link) {
  await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.fill('input[name="password"]', NEW_PASSWORD);
  await page.fill('input[name="confirmPassword"]', NEW_PASSWORD);
  await submit(/\/login/);
  check(page.url().includes('/login'), 'reset redirects back to sign in');

  await page.fill('input[name="email"]', EMAIL);
  await page.fill('input[name="password"]', NEW_PASSWORD);
  await submit(/\/dashboard|\/login/);
  if (!page.url().includes('/dashboard')) note('new-password sign-in said: ' + (await bodyText()).slice(0, 200));
  check(page.url().includes('/dashboard'), 'sign in with the NEW password works');

  // Sign out first: the point is that the OLD password is dead, and we are
  // currently signed in with the new one.
  await page.goto(B + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 90000 });
  const outAgain = await page.$('form[action="/api/auth/logout"] button');
  if (outAgain) {
    await Promise.all([
      page.waitForURL(/\/login/, { timeout: 90000 }).catch(() => {}),
      outAgain.click(),
    ]);
    await page.waitForTimeout(800);
  }
  await page.goto(B + '/login', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.fill('input[name="email"]', EMAIL);
  await page.fill('input[name="password"]', PASSWORD);
  await submit(/\/dashboard|\/login/);
  check(!page.url().includes('/dashboard'), 'the OLD password no longer works');
}

// ------------------------------------------------- 6. SEO SURFACE
for (const [path, label] of [
  ['/sitemap.xml', 'sitemap.xml'],
  ['/robots.txt', 'robots.txt'],
  ['/opengraph-image', 'the social card'],
  ['/favicon.ico', 'the favicon'],
  ['/icon.png', 'the app icon'],
]) {
  const response = await page.request.get(B + path);
  check(response.ok(), `${label} responds 200 (${response.status()})`);
}
const sitemapXml = await (await page.request.get(B + '/sitemap.xml')).text();
check(/<urlset/.test(sitemapXml) && /tenvik\.co\.ke/.test(sitemapXml), 'the sitemap is well-formed and absolute');
check(!/\/dashboard|\/portal/.test(sitemapXml), 'the sitemap does not list the console or the portal');
const robotsTxt = await (await page.request.get(B + '/robots.txt')).text();
check(/Disallow: \/dashboard/.test(robotsTxt) && /sitemap\.xml/.test(robotsTxt), 'robots.txt blocks the console and points at the sitemap');

// ------------------------------------------------- 7. EVERY PAGE RESOLVES
for (const p of ['/', '/platform', '/integrations', '/security', '/pricing', '/about', '/docs', '/contact', '/sign-up', '/sign-in', '/login', '/forgot-password', '/reset-password', '/portal/login']) {
  const response = await page.request.get(B + p);
  check(response.ok(), `page ${p} responds ${response.status()}`);
}

await browser.close();
console.log(fail.length === 0 ? '\nALL CHECKS PASSED' : '\nFAILED: ' + fail.join(' | '));
process.exit(fail.length === 0 ? 0 : 1);
