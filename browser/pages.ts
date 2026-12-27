import { AxeBuilder } from '@axe-core/playwright';
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { startServer } from './server.ts';

// What the tests of every area share.

export const PASSWORD = 'correct horse battery';

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
export const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true });
export const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

export async function signUp(
  page: Page,
  server: Awaited<ReturnType<typeof startServer>>,
  onCodePage = () => Promise.resolve(),
): Promise<void> {
  await page.goto(`${server.origin}/signup`);
  await field(page, 'Name').fill('Ada');
  await field(page, 'Email').fill('ada@example.org');
  await field(page, 'Password').fill(PASSWORD);
  const code = await server.mailedCode(() => button(page, 'Sign up').click());
  await expect(heading(page, 'Check your email')).toBeFocused();
  await onCodePage();
  await field(page, 'Code').fill(code);
  await button(page, 'Confirm').click();
  await expect(heading(page, 'Boards')).toBeVisible();
}

/** The WCAG rules a program can check, light and dark, and nothing wider than the window. */
export async function checkAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`)).toEqual([]);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}
