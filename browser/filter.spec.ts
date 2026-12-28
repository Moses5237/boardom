import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  button,
  card,
  checkAccessible,
  expectCards,
  field,
  list,
  makeBoard,
  quickAdd,
  signUp,
  status,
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

const shots = process.env['SHOTS'];
const look = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};
const said = (page: Page) => page.getByRole('search').getByRole('status');

test('searching and filtering show only the cards that fit, and Clear brings all back', async ({ page }) => {
  await status(page, 'bread').selectOption('done');
  await expect(status(page, 'bread')).toHaveValue('done');
  await field(page, 'Search cards').fill('E');
  await expectCards(page, 'To do', ['bread', 'eggs']);
  await expect(said(page)).toHaveText('2 of 3 cards');
  await expect(list(page, 'To do').getByLabel('2 of 3 cards')).toBeVisible();
  await field(page, 'Filter by status').selectOption('Done');
  await expectCards(page, 'To do', ['bread']);
  // Nothing to choose from yet.
  await expect(field(page, 'Filter by label')).toHaveCount(0);
  await expect(field(page, 'Filter by person')).toHaveCount(0);
  await checkAccessible(page);
  await look(page, 'wide');
  await field(page, 'Search cards').fill('zebra');
  await expect(said(page)).toHaveText('No cards match');
  await expectCards(page, 'To do', []);
  await button(page, 'Clear').click();
  await expect(field(page, 'Search cards')).toBeFocused();
  await expect(field(page, 'Filter by status')).toHaveValue('');
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
});

test('a label can be filtered by, and stops doing so when it is deleted', async ({ page }) => {
  await button(page, 'Labels').click();
  await button(page, 'Add label').click();
  await field(page, 'Name').fill('Urgent');
  await button(page, 'Add label').last().click();
  await button(page, 'Close').click();
  await button(page, 'eggs').click();
  await page.getByRole('checkbox', { name: 'Urgent' }).check();
  await button(page, 'Close').click();
  await field(page, 'Filter by label').selectOption('Urgent');
  await expectCards(page, 'To do', ['eggs']);
  await button(page, 'Labels').click();
  await button(page, 'Edit label Urgent').click();
  await button(page, 'Delete label').click();
  await button(page, 'Delete').click();
  await button(page, 'Close').click();
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
  await expect(button(page, 'Clear')).toHaveCount(0);
});

test('on a phone the choices are behind a button, which says how many are in use', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const choice = field(page, 'Filter by status');
  await expect(choice).toBeHidden();
  await look(page, 'phone');
  await button(page, 'Filter').click();
  await choice.selectOption('Done');
  await expectCards(page, 'To do', []);
  await checkAccessible(page);
  await button(page, 'Filter (1)').click();
  await expect(choice).toBeHidden();
  await expect(said(page)).toHaveText('No cards match');
  await look(page, 'phone-on');
  await page.reload();
  await expect(choice).toBeHidden();
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
});

test('cards are added, moved and opened as usual while a filter is on', async ({ page }) => {
  await field(page, 'Search cards').fill('e');
  await expectCards(page, 'To do', ['bread', 'eggs']);
  // A new one shows although it doesn't fit, until the filter is changed.
  await quickAdd(page, 'Add card to To do', 'jam');
  await expectCards(page, 'To do', ['bread', 'eggs', 'jam']);
  await button(page, 'Actions for bread').click();
  await page.getByRole('menuitem', { name: 'Move to Shop' }).click();
  await expectCards(page, 'Shop', ['bread']);
  await button(page, 'Actions for bread').click();
  await page.getByRole('menuitem', { name: 'Move to To do' }).click();
  // Among hidden cards its place would say nothing.
  await expect(page.getByText('Moved bread to To do', { exact: true })).toBeVisible();
  await button(page, 'Actions for bread').click();
  await page.getByRole('menuitem', { name: 'Move to Shop' }).click();
  await expect(page.getByText('Moved bread to Shop, place 1 of 1')).toBeVisible();
  await field(page, 'Search cards').fill('eg');
  await expectCards(page, 'To do', ['eggs']);
  await expectCards(page, 'Shop', []);
  await button(page, 'eggs').click();
  await button(page, 'Close').click();
  await expect(button(page, 'eggs')).toBeFocused();
  await button(page, 'Clear').click();
  await expectCards(page, 'To do', ['milk', 'eggs', 'jam']);
  await expectCards(page, 'Shop', ['bread']);
});

test('a card dragged past hidden ones lands beside the one that shows', async ({ page }) => {
  await quickAdd(page, 'Add card to To do', 'tea');
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs', 'tea']);
  // Leaves bread, eggs and tea; milk is hidden above them.
  await field(page, 'Search cards').fill('e');
  await expectCards(page, 'To do', ['bread', 'eggs', 'tea']);
  await card(page, 'tea').dragTo(card(page, 'bread'), { targetPosition: { x: 60, y: 4 } });
  await expectCards(page, 'To do', ['tea', 'bread', 'eggs']);
  await button(page, 'Clear').click();
  await expectCards(page, 'To do', ['milk', 'tea', 'bread', 'eggs']);
  await page.reload();
  await expectCards(page, 'To do', ['milk', 'tea', 'bread', 'eggs']);
});

test('a card changed here stays until the filter is changed, and the focus stays on it', async ({ page }) => {
  const filter = field(page, 'Filter by status');
  await filter.selectOption('Waiting');
  await status(page, 'bread').focus();
  await status(page, 'bread').selectOption('working');
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
  await expect(status(page, 'bread')).toBeFocused();
  await button(page, 'eggs').click();
  await field(page, 'Status of eggs').last().selectOption('done');
  await page.keyboard.press('Escape');
  await expect(button(page, 'eggs')).toBeFocused();
  await filter.selectOption('Done');
  await expectCards(page, 'To do', ['eggs']);
});

test('after deleting a card the focus goes to the nearest one that shows', async ({ page }) => {
  await field(page, 'Search cards').fill('k');
  await quickAdd(page, 'Add card to To do', 'cake');
  await expectCards(page, 'To do', ['milk', 'cake']);
  await button(page, 'Actions for milk').click();
  await page.getByRole('menuitem', { name: 'Delete card' }).click();
  await button(page, 'Delete').click();
  await expect(button(page, 'cake')).toBeFocused();
  await quickAdd(page, 'Add card to To do', 'tea');
  await button(page, 'Clear').click();
  await field(page, 'Search cards').fill('a');
  await expectCards(page, 'To do', ['bread', 'cake', 'tea']);
  await button(page, 'Actions for tea').click();
  await page.getByRole('menuitem', { name: 'Delete card' }).click();
  await button(page, 'Delete').click();
  await expect(button(page, 'cake')).toBeFocused();
});
