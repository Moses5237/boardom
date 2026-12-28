import { AxeBuilder } from '@axe-core/playwright';
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type { startServer } from './server.ts';

// What the tests of every area share.

export const PASSWORD = 'correct horse battery';

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
export const heading = (page: Page, name: string, level = 1) => page.getByRole('heading', { level, name, exact: true });
export const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

export async function signUp(
  page: Page,
  server: Awaited<ReturnType<typeof startServer>>,
  onCodePage = () => Promise.resolve(),
  name = 'Ada',
): Promise<void> {
  await page.goto(`${server.origin}/signup`);
  await field(page, 'Name').fill(name);
  await field(page, 'Email').fill(`${name.toLowerCase()}@example.org`);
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

export const list = (page: Page, title: string) => page.getByRole('region', { name: title, exact: true });
export const card = (page: Page, title: string) => page.getByRole('listitem').filter({ hasText: title });
export const status = (page: Page, title: string) => card(page, title).getByLabel(`Status of ${title}`);

export async function quickAdd(page: Page, label: string, title: string): Promise<void> {
  await field(page, label).fill(title);
  await field(page, label).press('Enter');
}

const cardsIn = (where: Locator) => where.getByRole('listitem').locator('.card-title').allTextContents();
export const expectCards = (page: Page, title: string, cards: string[]) =>
  expect.poll(() => cardsIn(list(page, title))).toEqual(cards);

/** A board with To do: milk, bread, eggs, and an empty list Shop. */
export async function makeBoard(page: Page): Promise<void> {
  await field(page, 'Title').fill('Home');
  await button(page, 'Add board').click();
  await expect(heading(page, 'Home')).toBeVisible();
  for (const title of ['To do', 'Shop']) {
    await quickAdd(page, 'Add list', title);
    await expect(list(page, title)).toBeVisible();
  }
  // Changes are sent one by one, so once the last is answered all are saved.
  const last = page.waitForResponse((r) => r.request().postData()?.includes('"eggs"') === true);
  for (const title of ['milk', 'bread', 'eggs']) await quickAdd(page, 'Add card to To do', title);
  expect((await last).ok()).toBe(true);
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
}

/** Waits until the server has what the page shows. */
export const settled = async (page: Page, act: () => Promise<unknown>, path: string) => {
  const [answer] = await Promise.all([page.waitForResponse((r) => r.url().includes(path)), act()]);
  expect(answer.ok()).toBe(true);
};

/** The board's owner invites Bob. */
export async function invite(page: Page, role: 'Can edit' | 'Can view'): Promise<void> {
  await button(page, 'Members').click();
  await field(page, 'Email').fill('bob@example.org');
  await field(page, 'Role').selectOption(role);
  await button(page, 'Invite').click();
  await expect(page.getByText('Invited bob@example.org.')).toBeVisible();
}

export async function join(bob: Page): Promise<void> {
  await bob.reload();
  await button(bob, 'Join Home').click();
  await expect(heading(bob, 'Home')).toBeVisible();
}

/** As behind a web filter: what others change isn't told, so this page is an old one until it is read again. */
export async function withoutLive(page: Page): Promise<void> {
  await page.routeWebSocket(/\/api\/live$/, (line) => void line.close());
  await page.reload();
}
