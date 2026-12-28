import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { button, card, checkAccessible, expectCards, field, heading, makeBoard, quickAdd, signUp } from './pages.ts';
import { startServer } from './server.ts';

let server: Awaited<ReturnType<typeof startServer>>;
let bob: Page;

/** Ada has a board; Bob has an account, in a browser of his own. */
test.beforeEach(async ({ page, browser }) => {
  server = await startServer();
  await signUp(page, server);
  await makeBoard(page);
  bob = await (await browser.newContext()).newPage();
  await signUp(bob, server, undefined, 'Bob');
});
test.afterEach(async () => {
  await bob.context().close();
  await server.stop();
});

async function invite(page: Page, role: 'Can edit' | 'Can view'): Promise<void> {
  await button(page, 'Members').click();
  await field(page, 'Email').fill('bob@example.org');
  await field(page, 'Role').selectOption(role);
  await button(page, 'Invite').click();
  await expect(page.getByText('Invited bob@example.org.')).toBeVisible();
}

async function join(): Promise<void> {
  await bob.reload();
  await button(bob, 'Join Home').click();
  await expect(heading(bob, 'Home')).toBeVisible();
}

/** Whether the browser would warn about unsaved text. */
const asksBeforeClosing = (who: Page) =>
  who.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));

test('someone invited joins and edits; made a viewer, they only look; removed, they are out', async ({ page }) => {
  await invite(page, 'Can edit');
  await checkAccessible(page);
  await bob.reload();
  await expect(bob.getByText('From Ada (ada@example.org)')).toBeVisible();
  await checkAccessible(bob);
  await join();
  await quickAdd(bob, 'Add card to Shop', 'cheese');
  await expectCards(bob, 'Shop', ['cheese']);
  await button(bob, 'Members').click();
  await expect(bob.getByText('Bob (you)')).toBeVisible();
  await expect(bob.getByText('ada@example.org')).toHaveCount(0);
  await expect(button(bob, 'Invite')).toHaveCount(0);

  await page.reload();
  await expectCards(page, 'Shop', ['cheese']);
  await button(page, 'Members').click();
  const saved = page.waitForResponse((r) => r.request().method() === 'PATCH');
  await field(page, 'Role of Bob').selectOption('Can view');
  expect((await saved).ok()).toBe(true);
  await bob.reload();
  await expect(bob.getByText('View only')).toBeVisible();
  await expect(field(bob, 'Add card to Shop')).toHaveCount(0);

  await button(page, 'Remove Bob').click();
  await expect(page.getByText('Remove Bob from this board?')).toBeVisible();
  await button(page, 'Remove').click();
  await expect(page.getByText('bob@example.org')).toHaveCount(0);
  await bob.reload();
  await expect(bob.getByText('Board not found')).toBeVisible();
});

test('an invite can be declined, or taken back before it is answered', async ({ page }) => {
  await invite(page, 'Can view');
  await bob.reload();
  await button(bob, 'Decline Home').click();
  await expect(button(bob, 'Join Home')).toHaveCount(0);
  await expect(heading(bob, 'Boards')).toBeFocused();

  await button(page, 'Close').click();
  await invite(page, 'Can view');
  await bob.reload();
  await expect(button(bob, 'Join Home')).toBeVisible();
  await button(page, 'Remove bob@example.org').click();
  await expect(button(page, 'Remove bob@example.org')).toHaveCount(0);
  await button(bob, 'Join Home').click();
  await expect(bob.getByRole('alert').filter({ hasText: 'This invite no longer works' })).toBeVisible();
  await expect(button(bob, 'Join Home')).toHaveCount(0);
});

test('people can leave, but a board keeps an owner', async ({ page }) => {
  await invite(page, 'Can edit');
  await join();
  await button(page, 'Leave board').click();
  await button(page, 'Leave').click();
  await expect(page.getByText('A board needs an owner.')).toBeInViewport();
  await button(bob, 'Members').click();
  await button(bob, 'Leave board').click();
  await button(bob, 'Leave').click();
  await expect(heading(bob, 'Boards')).toBeVisible();
  await expect(bob.getByText('No boards yet')).toBeVisible();
});

test('a description someone was typing is still there when they may only view', async ({ page }) => {
  await invite(page, 'Can edit');
  await join();
  await button(bob, 'milk').click();
  await field(bob, 'Description').fill('two bottles');
  await page.reload();
  await button(page, 'Members').click();
  const saved = page.waitForResponse((r) => r.request().method() === 'PATCH');
  await field(page, 'Role of Bob').selectOption('Can view');
  expect((await saved).ok()).toBe(true);
  bob.on('dialog', (d) => void d.accept());
  await bob.reload();
  await expect(card(bob, 'milk')).toBeVisible();
  await button(bob, 'milk').click();
  await expect(bob.getByText('two bottles')).toBeVisible();
  await button(bob, 'Discard my text').click();
  await expect(bob.getByText('two bottles')).toHaveCount(0);
});

test('an owner who is made an editor by another owner loses the buttons of one', async ({ page }) => {
  await invite(page, 'Can edit');
  await join();
  await page.reload();
  await button(page, 'Members').click();
  await field(page, 'Role of Bob').selectOption('Owner');
  await expect(page.locator('.said')).toHaveText('Saved');
  await bob.reload();
  await button(bob, 'Members').click();
  await expect(button(bob, 'Invite')).toBeVisible();
  await field(page, 'Role of Bob').selectOption('Can edit');
  await expect(page.locator('.said')).toHaveText('Saved');
  await field(bob, 'Role of Ada').selectOption('Can view');
  await expect(bob.getByText('Only an owner can do that')).toBeVisible();
  await expect(button(bob, 'Invite')).toHaveCount(0);
  await button(bob, 'Close').click();
  await expect(button(bob, 'Board settings')).toHaveCount(0);

  await field(page, 'Role of Ada').selectOption('Can view');
  await expect(page.getByText('You won’t be an owner any more')).toBeVisible();
  await button(page, 'Cancel').click();
  await expect(field(page, 'Role of Ada')).toHaveValue('owner');
});

test('someone who is removed can still copy what they had not saved', async ({ page }) => {
  await invite(page, 'Can edit');
  await join();
  await button(bob, 'milk').click();
  await field(bob, 'Description').fill('two bottles');
  expect(await asksBeforeClosing(bob)).toBe(true);
  await page.reload();
  await button(page, 'Members').click();
  await button(page, 'Remove Bob').click();
  await button(page, 'Remove').click();
  await expect(page.getByText('bob@example.org')).toHaveCount(0);
  await button(bob, 'Save description').click();
  await expect(bob.getByText('Board not found')).toBeVisible();
  await expect(bob.getByText('two bottles')).toBeVisible();
  // It can't be saved any more, so closing the tab doesn't ask.
  expect(await asksBeforeClosing(bob)).toBe(false);
  await button(bob, 'Discard my text').click();
  await expect(bob.getByText('two bottles')).toHaveCount(0);
});

test('joining works again after a lost answer, and leaving takes unsaved text along', async ({ page }) => {
  await invite(page, 'Can edit');
  await bob.reload();
  await bob.route('**/accept', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await button(bob, 'Join Home').click();
  await expect(bob.getByRole('alert').filter({ hasText: 'No connection' })).toBeVisible();
  await bob.getByRole('main').getByRole('listitem').getByRole('link', { name: 'Home' }).click();
  await button(bob, 'milk').click();
  await field(bob, 'Description').fill('two bottles');
  await button(bob, 'Close').click();
  await button(bob, 'Members').click();
  await button(bob, 'Leave board').click();
  await expect(bob.getByText('Text you haven’t saved will be lost.')).toBeVisible();
  await button(bob, 'Leave').click();
  await expect(bob.getByText('No boards yet')).toBeVisible();
  expect(await bob.evaluate(() => Object.keys(sessionStorage).length)).toBe(0);
});

test('a board opened before joining opens after it', async ({ page }) => {
  await bob.goto(page.url());
  await expect(bob.getByText('Board not found')).toBeVisible();
  await invite(page, 'Can edit');
  await bob.getByRole('main').getByRole('link', { name: 'Boards' }).click();
  await button(bob, 'Join Home').click();
  await expect(heading(bob, 'Home')).toBeVisible();
});

test('a refused invite takes away the buttons of an owner; leaving first shows what was refused', async ({ page }) => {
  await invite(page, 'Can edit');
  await join();
  await page.reload();
  await button(page, 'Members').click();
  await field(page, 'Role of Bob').selectOption('Owner');
  await expect(page.locator('.said')).toHaveText('Saved');
  await bob.reload();
  await button(bob, 'Members').click();
  await expect(button(bob, 'Invite')).toBeVisible();
  await field(page, 'Role of Bob').selectOption('Can view');
  await expect(field(page, 'Role of Bob')).toHaveValue('viewer');
  await expect(page.locator('.said')).toHaveText('Saved');
  await field(bob, 'Email').fill('eve@example.org');
  await button(bob, 'Invite').click();
  await expect(bob.getByText('Only an owner can do that')).toBeVisible();
  await expect(button(bob, 'Invite')).toHaveCount(0);

  await field(page, 'Role of Bob').selectOption('Can edit');
  await expect(field(page, 'Role of Bob')).toHaveValue('editor');
  await bob.reload();
  await expectCards(bob, 'To do', ['milk', 'bread', 'eggs']);
  await bob.route('**/api/**', (route) => route.abort());
  await quickAdd(bob, 'Add card to Shop', 'cheese');
  await expect(bob.getByText('1 change not saved yet')).toBeVisible();
  await field(page, 'Role of Bob').selectOption('Can view');
  await expect(field(page, 'Role of Bob')).toHaveValue('viewer');
  await bob.unroute('**/api/**');
  await button(bob, 'Members').click();
  await button(bob, 'Leave board').click();
  await button(bob, 'Leave').click();
  await expect(bob.getByRole('dialog').getByText('Not saved: new “cheese”.')).toBeVisible();
  await button(bob, 'Leave').click();
  await expect(heading(bob, 'Boards')).toBeVisible();
});
