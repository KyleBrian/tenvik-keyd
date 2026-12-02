/**
 * Sign a browser context in through Auth0's hosted login.
 *
 * Auth0 owns the credential, so the platform has no password endpoint to
 * post to. The scripts drive the same hosted page a person would, and the
 * session is whatever the bridge hands back.
 */
export async function signIn(context, base, { email, password }) {
  const origin = new URL(base).origin;
  const page = await context.newPage();

  await page.goto(`${base}/auth/login`, { waitUntil: "domcontentloaded" });
  await page.waitForURL((url) => url.origin !== origin, { timeout: 30_000 });

  const emailField = page.locator('input[name="username"], input[type="email"]').first();
  const passwordField = page.locator('input[name="password"]');
  const submit = page.locator('button[type="submit"]').first();

  await emailField.fill(email);
  if (!(await passwordField.isVisible().catch(() => false))) {
    await submit.click();
    await passwordField.waitFor({ state: "visible", timeout: 15_000 });
  }

  await passwordField.fill(password);
  await submit.click();

  await page.waitForURL(
    (url) => url.origin === origin && !url.pathname.startsWith("/login"),
    { timeout: 60_000 },
  );
  await page.close();
}
