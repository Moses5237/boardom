import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { button, checkAccessible, field, heading, signUp } from './pages.ts';
import { startServer } from './server.ts';

let server: Awaited<ReturnType<typeof startServer>>;

test.beforeEach(async ({ page }) => {
  server = await startServer();
  await signUp(page, server);
});
test.afterEach(async () => {
  await server.stop();
});

const list = (page: Page, title: string) => page.getByRole('region', { name: title, exact: true });
const card = (page: Page, title: string) => page.getByRole('listitem').filter({ hasText: title });
const status = (page: Page, title: string) => page.getByLabel(`Status of ${title}`);

async function quickAdd(page: Page, label: string, title: string): Promise<void> {
  await field(page, label).fill(title);
  await field(page, label).press('Enter');
}

const cardsIn = (where: Locator) => where.getByRole('listitem').getByRole('button').allTextContents();
const expectCards = (page: Page, title: string, cards: string[]) =>
  expect.poll(() => cardsIn(list(page, title))).toEqual(cards);

/** A board with To do: milk, bread, eggs, and an empty list Shop. */
async function makeBoard(page: Page): Promise<void> {
  await field(page, 'Title').fill('Home');
  await button(page, 'Add board').click();
  await expect(heading(page, 'Home')).toBeVisible();
  for (const title of ['To do', 'Shop']) {
    await quickAdd(page, 'New list', title);
    await expect(list(page, title)).toBeVisible();
  }
  for (const title of ['milk', 'bread', 'eggs']) await quickAdd(page, 'New card in To do', title);
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
}

/** Waits until the server has what the page shows. */
const settled = async (page: Page, act: () => Promise<unknown>, path: string) => {
  const [answer] = await Promise.all([page.waitForResponse((r) => r.url().includes(path)), act()]);
  expect(answer.ok()).toBe(true);
};

test('lists, cards and their status are still there after a reload', async ({ page }) => {
  await makeBoard(page);
  await expect(status(page, 'milk')).toHaveValue('waiting');
  await settled(page, () => status(page, 'milk').selectOption('done'), '/api/cards/');
  await expect(page.getByText('milk: Done.')).toBeVisible();
  await page.reload();
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
  await expect(status(page, 'milk')).toHaveValue('done');
  await page.getByRole('link', { name: 'Boardom' }).click();
  await page.getByRole('link', { name: 'Home' }).click();
  await expect(heading(page, 'Home')).toBeVisible();
});

test('cards are dragged within a list and to another, and stay there', async ({ page }) => {
  await makeBoard(page);
  await settled(
    page,
    () => card(page, 'eggs').dragTo(card(page, 'milk'), { targetPosition: { x: 40, y: 4 } }),
    '/move',
  );
  await expectCards(page, 'To do', ['eggs', 'milk', 'bread']);
  await settled(page, () => card(page, 'milk').dragTo(list(page, 'Shop')), '/move');
  await expectCards(page, 'To do', ['eggs', 'bread']);
  await expectCards(page, 'Shop', ['milk']);
  await expect(page.getByText('Moved milk to Shop, place 1 of 1.')).toBeVisible();
  await page.reload();
  await expectCards(page, 'To do', ['eggs', 'bread']);
  await expectCards(page, 'Shop', ['milk']);
});

test('a card is moved with the keyboard alone, and the move undone', async ({ page }) => {
  await makeBoard(page);
  await button(page, 'bread').focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'bread' });
  await dialog.getByLabel('List').selectOption({ label: 'Shop' });
  await button(page, 'Move').focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expectCards(page, 'Shop', ['bread']);
  await button(page, 'Undo').click();
  await expect(page.getByText('Undone.')).toBeVisible();
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
  await page.reload();
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
});

test('Esc closes a card and the focus goes back to it', async ({ page }) => {
  await makeBoard(page);
  await button(page, 'bread').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(button(page, 'bread')).toBeFocused();
});

test('a refused change goes back, says why, and gives the typed title back', async ({ page }) => {
  await makeBoard(page);
  const refusal = { status: 409, json: { error: 'full', message: 'A list can hold 500 at most.' } };
  await page.route('**/api/lists/*/cards', (route) => route.fulfill(refusal));
  await quickAdd(page, 'New card in Shop', 'cheese');
  await expect(page.getByText('A list can hold 500 at most.')).toBeVisible();
  await expect(field(page, 'New card in Shop')).toHaveValue('cheese');
  await expect(list(page, 'Shop').getByRole('listitem')).toHaveCount(0);
});

test('a card added while the connection is down can be added again', async ({ page }) => {
  await makeBoard(page);
  await page.route('**/api/**', (route) => route.abort());
  await quickAdd(page, 'New card in Shop', 'cheese');
  await expect(page.getByText('Cannot reach Boardom. Check your connection.')).toBeVisible();
  await expect(field(page, 'New card in Shop')).toHaveValue('cheese');
  await page.unroute('**/api/**');
  await button(page, 'Try again').click();
  await expect(list(page, 'Shop').getByRole('listitem')).toHaveCount(0);
  await field(page, 'New card in Shop').press('Enter');
  await expectCards(page, 'Shop', ['cheese']);
});

test('renaming, ordering and deleting lists; deleting asks and says how many cards go', async ({ page }) => {
  await makeBoard(page);
  await button(page, 'Settings for list Shop').click();
  await field(page, 'Title').fill('Market');
  await button(page, 'Save').click();
  await button(page, 'Settings for list Market').click();
  await page.getByLabel('Place').selectOption('1 of 2');
  await settled(page, () => button(page, 'Move').click(), '/move');
  await page.reload();
  await expect(page.getByRole('region').first()).toHaveAccessibleName('Market');

  await button(page, 'Settings for list To do').click();
  await button(page, 'Delete list').click();
  await expect(page.getByText('Delete list “To do” and its 3 cards? This cannot be undone.')).toBeVisible();
  await expect(button(page, 'Cancel')).toBeFocused();
  await button(page, 'Cancel').click();
  await button(page, 'Delete list').click();
  await settled(page, () => button(page, 'Delete').click(), '/api/lists/');
  await expect(list(page, 'To do')).toBeHidden();
});

test('a deleted board is gone from the list, and its address says so', async ({ page }) => {
  await makeBoard(page);
  const address = page.url();
  await button(page, 'Board settings').click();
  await button(page, 'Delete board').click();
  await button(page, 'Delete').click();
  await expect(page.getByText('No boards yet.')).toBeVisible();
  await page.goto(address);
  await expect(page.getByText('This board does not exist, or you are not on it.')).toBeVisible();
});

test('the boards, a board and its dialogs pass the accessibility rules on a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await checkAccessible(page);
  await makeBoard(page);
  await status(page, 'milk').selectOption('done');
  await expect(page.getByText('milk: Done.')).toBeVisible();
  await checkAccessible(page);
  await button(page, 'eggs').click();
  await checkAccessible(page);
  await button(page, 'Delete card').click();
  await checkAccessible(page);
});

test('a card whose answer was lost is not made twice when added again', async ({ page }) => {
  await makeBoard(page);
  await page.route('**/api/lists/*/cards', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await quickAdd(page, 'New card in Shop', 'cheese');
  await expect(field(page, 'New card in Shop')).toHaveValue('cheese');
  await page.unroute('**/api/lists/*/cards');
  await settled(page, () => field(page, 'New card in Shop').press('Enter'), '/cards');
  await page.reload();
  await expectCards(page, 'Shop', ['cheese']);
});
