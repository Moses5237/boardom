import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { startServer } from './server.ts';

const PASSWORD = 'correct horse battery';
let server: Awaited<ReturnType<typeof startServer>>;

test.beforeEach(async () => {
  server = await startServer();
});
test.afterEach(async () => {
  await server.stop();
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

async function signUp(page: Page, onCodePage = () => Promise.resolve()): Promise<void> {
  await page.goto(`${server.origin}/signup`);
  await field(page, 'Name').fill('Ada');
  await field(page, 'Email').fill('ada@example.org');
  await field(page, 'Password').fill(PASSWORD);
  const code = await server.mailedCode(() => button(page, 'Sign up').click());
  await expect(heading(page, 'Check your email')).toBeFocused();
  await onCodePage();
  await field(page, 'Code').fill(code);
  await button(page, 'Confirm').click();
  await expect(heading(page, 'Account')).toBeVisible();
}

test('sign up, stay logged in after a reload, log out and in again', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (err) => problems.push(err.message));
  page.on('console', (m) => {
    // The browser itself reports every 4xx answer; the wrong password below is one.
    if (m.type() === 'error' && !m.text().includes('401')) problems.push(m.text());
  });
  await page.goto(server.origin);
  await expect(page).toHaveURL(/\/login$/);
  await signUp(page);
  await expect(page).toHaveURL(`${server.origin}/`);
  await page.reload();
  await expect(page.getByText('Ada (ada@example.org)')).toBeVisible();
  await button(page, 'Log out').click();
  await expect(heading(page, 'Log in')).toBeVisible();
  await page.reload();
  await expect(heading(page, 'Log in')).toBeVisible();

  await field(page, 'Email').fill('ada@example.org');
  await field(page, 'Password').fill('not the password');
  await button(page, 'Log in').click();
  await expect(page.getByText('The email or password is wrong.')).toBeVisible();
  await expect(field(page, 'Email')).toBeFocused();
  await field(page, 'Password').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Account')).toBeVisible();
  expect(problems).toEqual([]);
});

test('the code page survives a reload, as when a phone drops the tab', async ({ page }) => {
  await page.goto(`${server.origin}/signup`);
  await field(page, 'Name').fill('Ada');
  await field(page, 'Email').fill('ada@example.org');
  await field(page, 'Password').fill(PASSWORD);
  const code = await server.mailedCode(() => button(page, 'Sign up').click());
  await expect(heading(page, 'Check your email')).toBeVisible();
  await page.reload();
  await field(page, 'Code').fill(code);
  await button(page, 'Confirm').click();
  await expect(heading(page, 'Account')).toBeVisible();
});

test('a forgotten password is reset with a mailed code', async ({ page }) => {
  await signUp(page);
  await button(page, 'Log out').click();
  await page.getByRole('link', { name: 'Forgot password' }).click();
  await field(page, 'Email').fill('ada@example.org');
  const code = await server.mailedCode(() => button(page, 'Send code').click());
  await field(page, 'Code').fill(code);
  await field(page, 'New password').fill('a brand new password');
  await button(page, 'Save password').click();
  await expect(heading(page, 'Account')).toBeVisible();
});

test('changing the password logs out the other browser, not this one', async ({ page, browser }) => {
  await signUp(page);
  const other = await (await browser.newContext()).newPage();
  await other.goto(`${server.origin}/login`);
  await field(other, 'Email').fill('ada@example.org');
  await field(other, 'Password').fill(PASSWORD);
  await button(other, 'Log in').click();
  await expect(heading(other, 'Account')).toBeVisible();

  await field(page, 'Current password').fill(PASSWORD);
  await field(page, 'New password').fill('a brand new password');
  await button(page, 'Save password').click();
  await expect(page.getByText('Password changed.')).toBeVisible();
  await expect(page.getByText('Password changed.')).toBeFocused();
  await expect(field(page, 'Current password')).toHaveValue('');
  await field(page, 'Current password').fill('not it at all');
  await field(page, 'New password').fill('yet another password');
  await button(page, 'Save password').click();
  await expect(page.getByText('The current password is wrong.')).toBeVisible();
  await expect(page.getByText('Password changed.')).toBeHidden();
  await other.reload();
  await expect(heading(other, 'Log in')).toBeVisible();
  await page.reload();
  await expect(heading(page, 'Account')).toBeVisible();
  await other.context().close();
});

test('six tabs opening at once all stay logged in', async ({ page, context }) => {
  await signUp(page);
  const tabs = await Promise.all(Array.from({ length: 6 }, () => context.newPage()));
  await Promise.all(tabs.map((tab) => tab.goto(server.origin)));
  for (const tab of tabs) await expect(heading(tab, 'Account')).toBeVisible();
  await page.reload();
  await expect(heading(page, 'Account')).toBeVisible();
});

test('an unreachable server is not shown as being logged out', async ({ page }) => {
  await signUp(page);
  await page.route('**/api/auth/refresh', (route) => route.abort());
  await page.reload();
  await expect(page.getByText('Cannot reach Boardom. Check your connection.')).toBeVisible();
  await page.unroute('**/api/auth/refresh');
  await button(page, 'Try again').click();
  await expect(heading(page, 'Account')).toBeVisible();
});

test('every page passes the accessibility rules, light and dark, and fits a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const check = async () => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`)).toEqual([]);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  };
  for (const [path, title] of [
    ['login', 'Log in'],
    ['signup', 'Sign up'],
    ['forgot', 'Forgot password'],
  ] as const) {
    await page.goto(`${server.origin}/${path}`);
    await expect(heading(page, title)).toBeVisible();
    await check();
  }
  await field(page, 'Email').fill('nobody@example.org');
  await button(page, 'Send code').click();
  await expect(heading(page, 'Set a new password')).toBeVisible();
  await check();
  await button(page, 'Start again').click();
  await expect(heading(page, 'Forgot password')).toBeVisible();
  await signUp(page, check);
  await check();
  await page.goto(`${server.origin}/nothing-here`);
  await expect(heading(page, 'Page not found')).toBeVisible();
  await check();
  await page.route('**/api/auth/refresh', (route) => route.abort());
  await page.reload();
  await expect(button(page, 'Try again')).toBeVisible();
  await check();
});

test('a refused access token is renewed, not taken for being logged out', async ({ page }) => {
  await signUp(page);
  let refusals = 0;
  await page.route('**/api/account/password', (route) =>
    refusals++ === 0
      ? route.fulfill({ status: 401, json: { error: 'signed_out', message: 'Log in again.' } })
      : route.continue(),
  );
  await field(page, 'Current password').fill(PASSWORD);
  await field(page, 'New password').fill('a brand new password');
  await button(page, 'Save password').click();
  await expect(page.getByText('Password changed.')).toBeVisible();
});

test('when the answer to a code is lost, the page says it may have worked', async ({ page }) => {
  await page.goto(`${server.origin}/signup`);
  await field(page, 'Name').fill('Ada');
  await field(page, 'Email').fill('ada@example.org');
  await field(page, 'Password').fill(PASSWORD);
  const code = await server.mailedCode(() => button(page, 'Sign up').click());
  await page.route('**/api/auth/confirm', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await field(page, 'Code').fill(code);
  await button(page, 'Confirm').click();
  await expect(page.getByText('It may have worked: try logging in.')).toBeVisible();
  await page.getByRole('link', { name: 'Back to log in' }).click();
  await field(page, 'Email').fill('ada@example.org');
  await field(page, 'Password').fill(PASSWORD);
  await button(page, 'Log in').click();
  await expect(heading(page, 'Account')).toBeVisible();
});

test('with sign-up closed the page says so', async ({ page }) => {
  const closed = await startServer('closed');
  try {
    await page.goto(`${closed.origin}/signup`);
    await expect(page.getByText('Boardom is not taking new accounts yet.')).toBeVisible();
    await expect(field(page, 'Email')).toBeHidden();
  } finally {
    await closed.stop();
  }
});
