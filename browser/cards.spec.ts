import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  button,
  card,
  checkAccessible,
  expectCards,
  field,
  heading,
  list,
  makeBoard,
  quickAdd,
  settled,
  signUp,
  status,
  withoutLive,
} from './pages.ts';
import { startServer } from './server.ts';

let server: Awaited<ReturnType<typeof startServer>>;

test.beforeEach(async ({ page }) => {
  server = await startServer();
  await signUp(page, server);
  await makeBoard(page);
});
test.afterEach(async () => {
  await server.stop();
});

const description = (page: Page) => page.getByRole('textbox', { name: 'Description' });
const items = (page: Page) => page.getByRole('region', { name: 'Checklist' }).getByRole('checkbox');

/** YYYY-MM-DD, so many days from today where the browser is. */
const dayFromNow = (page: Page, days: number) =>
  page.evaluate((n) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, days);

async function addLabel(page: Page, name: string, colour: string): Promise<void> {
  await button(page, 'Labels').click();
  await field(page, 'Name').fill(name);
  await field(page, 'Color').selectOption(colour);
  await settled(page, () => button(page, 'Add label').click(), '/labels');
  await button(page, 'Close').click();
}

test('a description is saved and still there after a reload', async ({ page }) => {
  await button(page, 'milk').click();
  await description(page).fill('Two litres.\nFull fat <b>not</b> skimmed.');
  await button(page, 'Save description').click();
  await expect(page.getByText('Not saved yet')).toBeHidden();
  await expect(description(page)).toBeFocused();
  await page.reload();
  await button(page, 'milk').click();
  await expect(description(page)).toHaveValue('Two litres.\nFull fat <b>not</b> skimmed.');
});

test('typed text survives a lost connection, closing the card and a reload', async ({ page }) => {
  await button(page, 'milk').click();
  await description(page).fill('Two litres.');
  await page.route('**/description', (route) => route.abort());
  await button(page, 'Save description').click();
  await expect(page.getByText('No connection')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.unroute('**/description');
  await page.reload();
  await button(page, 'milk').click();
  await expect(description(page)).toHaveValue('Two litres.');
  await expect(page.getByText('Not saved yet')).toBeVisible();
  await button(page, 'Save description').click();
  await expect(page.getByText('Not saved yet')).toBeHidden();
});

test('when another window saved first, both texts are shown and neither is lost', async ({ page }) => {
  await withoutLive(page);
  const other = await page.context().newPage();
  await other.goto(page.url());
  for (const p of [page, other]) await button(p, 'milk').click();
  await description(page).fill('mine');
  await description(other).fill('theirs');
  await button(other, 'Save description').click();
  await expect(other.getByText('Not saved yet')).toBeHidden();
  await button(page, 'Save description').click();
  const note = page.getByRole('alert').filter({ hasText: 'Someone changed this' });
  await expect(note).toContainText('theirs');
  await expect(description(page)).toHaveValue('mine');
  await button(page, 'Save description').click();
  await expect(note).toBeHidden();
  await expect(page.getByText('Not saved yet')).toBeHidden();
  await other.reload();
  await button(other, 'milk').click();
  await expect(description(other)).toHaveValue('mine');
});

test('a due date shows on the card, says when it has passed, and comes off', async ({ page }) => {
  await button(page, 'milk').click();
  const tomorrow = await dayFromNow(page, 1);
  await settled(page, () => field(page, 'Due date').last().fill(tomorrow), '/api/cards/');
  await button(page, 'Close').click();
  await expect(card(page, 'milk')).toContainText('Due ');
  await button(page, 'milk').click();
  const yesterday = await dayFromNow(page, -1);
  await settled(page, () => field(page, 'Due date').last().fill(yesterday), '/api/cards/');
  await button(page, 'Close').click();
  await expect(card(page, 'milk')).toContainText('Overdue ');
  await status(page, 'milk').selectOption('done');
  await expect(card(page, 'milk')).not.toContainText('Overdue ');
  await page.reload();
  await expect(card(page, 'milk')).toContainText('Due ');
  await button(page, 'milk').click();
  await settled(page, () => button(page, 'Remove date').click(), '/api/cards/');
  await expect(page.getByText('No date')).toBeVisible();
  await expect(field(page, 'Due date').last()).toBeFocused();
});

test('typed by keyboard, a date is saved once, half a date is not, and an emptied one comes off', async ({ page }) => {
  const due = field(page, 'Due date').last();
  const sent: (string | null)[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PATCH') sent.push(r.postData());
  });
  await button(page, 'milk').click();
  await due.focus();
  await page.keyboard.type('0202');
  await heading(page, 'milk', 2).click();
  await expect(page.getByText('Enter a full date')).toBeVisible();
  await due.focus();
  await settled(page, () => page.keyboard.type('02022040'), '/api/cards/');
  await expect(due).toHaveValue('2040-02-02');
  expect(sent).toEqual(['{"due":"2040-02-02"}']);
  await heading(page, 'milk', 2).click();
  await due.focus();
  for (const key of ['Backspace', 'ArrowRight', 'Backspace', 'ArrowRight', 'Backspace']) await page.keyboard.press(key);
  await settled(page, () => heading(page, 'milk', 2).click(), '/api/cards/');
  await expect(page.getByText('No date')).toBeVisible();
});

test('with many lists, the menu opens the card where it is moved', async ({ page }) => {
  for (const title of ['A', 'B', 'C', 'D', 'E']) await quickAdd(page, 'Add list', title);
  await expect(list(page, 'E')).toBeVisible();
  await button(page, 'Actions for milk').click();
  await page.getByRole('menuitem', { name: 'Move to…' }).click();
  await expect(field(page, 'List')).toBeFocused();
  await field(page, 'List').selectOption('E');
  await button(page, 'Move').click();
  await expectCards(page, 'E', ['milk']);
});

test('labels are made, put on a card, changed and deleted', async ({ page }) => {
  await addLabel(page, 'Urgent', 'red');
  await button(page, 'milk').click();
  await settled(page, () => page.getByRole('checkbox', { name: 'Urgent' }).check(), '/labels/');
  await button(page, 'Close').click();
  await expect(card(page, 'milk')).toContainText('Urgent');
  await button(page, 'Labels').click();
  await button(page, 'Edit label Urgent').click();
  await field(page, 'Name').first().fill('Soon');
  await settled(page, () => button(page, 'Save').click(), '/api/labels/');
  await expect(button(page, 'Edit label Soon')).toBeFocused();
  await button(page, 'Close').click();
  await page.reload();
  await expect(card(page, 'milk')).toContainText('Soon');
  await button(page, 'Labels').click();
  await button(page, 'Edit label Soon').click();
  await button(page, 'Delete label').click();
  await expect(page.getByText('Delete “Soon”? It comes off every card.')).toBeVisible();
  await settled(page, () => button(page, 'Delete').click(), '/api/labels/');
  await button(page, 'Close').click();
  await expect(card(page, 'milk')).not.toContainText('Soon');
});

test('a checklist is filled, ticked, ordered and counted on the card', async ({ page }) => {
  await button(page, 'milk').click();
  for (const title of ['one', 'two', 'three']) await quickAdd(page, 'Add item', title);
  await expect(items(page)).toHaveCount(3);
  await page.getByRole('checkbox', { name: 'one' }).check();
  await button(page, 'Edit item three').click();
  await settled(page, () => button(page, 'Move up').click(), '/move');
  await expect(button(page, 'Edit item three')).toBeFocused();
  await button(page, 'Edit item three').click();
  await button(page, 'Edit item two').click();
  await button(page, 'Delete item').click();
  await settled(page, () => button(page, 'Delete').click(), '/api/items/');
  await expect(button(page, 'Edit item three')).toBeFocused();
  await button(page, 'Close').click();
  await expect(card(page, 'milk')).toContainText('1 of 2 done');
  await page.reload();
  await expect(card(page, 'milk')).toContainText('1 of 2 done');
  await button(page, 'milk').click();
  await expect(items(page)).toHaveCount(2);
  await expect(page.getByRole('checkbox', { name: 'one' })).toBeChecked();
});

test('checklist changes made without a connection are sent later, with the card itself', async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await quickAdd(page, 'Add card to Shop', 'cheese');
  await button(page, 'cheese').click();
  await quickAdd(page, 'Add item', 'cheddar');
  await page.getByRole('checkbox', { name: 'cheddar' }).check();
  await button(page, 'Close').click();
  await expect(card(page, 'cheese')).toContainText('1 of 1 done');
  await expect(page.getByText('3 changes not saved yet')).toBeVisible();
  await page.unroute('**/api/**');
  await settled(page, () => button(page, 'Try again').click(), '/api/items/');
  await page.reload();
  await expect(card(page, 'cheese')).toContainText('1 of 1 done');
});

test('a full card and the labels pass the accessibility rules on a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const colour of ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'grey']) {
    await addLabel(page, `Label ${colour}`, colour);
  }
  await button(page, 'milk').click();
  for (const box of await page.getByRole('region', { name: 'Labels' }).getByRole('checkbox').all()) await box.check();
  await description(page).fill('Two litres.');
  await field(page, 'Due date').last().fill('2020-01-01');
  await quickAdd(page, 'Add item', 'one');
  await page.getByRole('checkbox', { name: 'one' }).check();
  await button(page, 'Edit item one').click();
  await checkAccessible(page);
  await button(page, 'Save description').click();
  await expect(page.getByText('Not saved yet')).toBeHidden();
  await button(page, 'Close').click();
  await expect(card(page, 'milk')).toContainText('Overdue');
  await checkAccessible(page);
  await page.screenshot({ path: 'node_modules/.cache/m4-board.png' });
  await button(page, 'milk').click();
  await page.setViewportSize({ width: 420, height: 1900 });
  await page.screenshot({ path: 'node_modules/.cache/m4-card.png' });
  await button(page, 'Close').click();
  await button(page, 'Labels').click();
  await button(page, 'Edit label Label red').click();
  await page.setViewportSize({ width: 320, height: 640 });
  await checkAccessible(page);
});

test('text typed on a card goes when the card is deleted, here or somewhere else', async ({ page }) => {
  const drafts = () => page.evaluate(() => Object.keys(sessionStorage).length);
  await button(page, 'milk').click();
  await description(page).fill('Two litres.');
  expect(await drafts()).toBe(1);
  await button(page, 'Delete card').click();
  await button(page, 'Delete').click();
  await expect.poll(drafts).toBe(0);

  await button(page, 'bread').click();
  await description(page).fill('Brown.');
  await button(page, 'Close').click();
  const other = await page.context().newPage();
  await other.goto(page.url());
  await button(other, 'bread').click();
  await button(other, 'Delete card').click();
  await settled(other, () => button(other, 'Delete').click(), '/api/cards/');
  expect(await drafts()).toBe(1);
  // Also when another card was opened last.
  await button(page, 'eggs').click();
  await expect.poll(drafts).toBe(0);
});
