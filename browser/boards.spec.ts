import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import {
  button,
  card,
  checkAccessible,
  expectCards,
  field,
  heading,
  list,
  makeBoard,
  PASSWORD,
  quickAdd,
  settled,
  signUp,
  status,
} from './pages.ts';
import { startServer } from './server.ts';

let server: Awaited<ReturnType<typeof startServer>>;

test.beforeEach(async ({ page }) => {
  server = await startServer();
  await signUp(page, server);
});
test.afterEach(async () => {
  await server.stop();
});

test('lists, cards and their status are still there after a reload', async ({ page }) => {
  await makeBoard(page);
  await expect(status(page, 'milk')).toHaveValue('waiting');
  await settled(page, () => status(page, 'milk').selectOption('done'), '/api/cards/');
  await expect(page.getByText('milk: Done.')).toBeVisible();
  await page.reload();
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
  await expect(status(page, 'milk')).toHaveValue('done');
  await page.getByRole('link', { name: 'Boardom' }).click();
  await page.getByRole('main').getByRole('link', { name: 'Home' }).click();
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

/** Presses Tab until the focus is there, as a person without a mouse does. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 40; i++) {
    if (await target.evaluate((e) => e === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

test('a card is moved with the keyboard alone, and the move undone with Ctrl+Z', async ({ page }) => {
  await makeBoard(page);
  await heading(page, 'Home').focus();
  await tabTo(page, button(page, 'bread'));
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'bread' });
  await tabTo(page, dialog.getByLabel('List', { exact: true }));
  await page.keyboard.press('S');
  await expect(dialog.getByLabel('List', { exact: true }).locator('option:checked')).toHaveText('Shop');
  await tabTo(page, button(page, 'Move'));
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expectCards(page, 'Shop', ['bread']);
  await expect(button(page, 'bread')).toBeFocused();
  await expect(button(page, 'Undo')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.getByText('Undone.')).toBeVisible();
  await expect(button(page, 'bread')).toBeFocused();
  await page.reload();
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
});

test('the focus stays by the card after renaming, deleting and cancelling', async ({ page }) => {
  await makeBoard(page);
  await button(page, 'bread').click();
  await field(page, 'Title').fill('   ');
  await button(page, 'Save').click();
  await expect(page.getByText('Enter a title.')).toBeVisible();
  await field(page, 'Title').fill('rolls');
  await button(page, 'Save').click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(button(page, 'rolls')).toBeFocused();
  await button(page, 'rolls').click();
  await button(page, 'Delete card').click();
  await button(page, 'Cancel').click();
  await expect(button(page, 'Delete card')).toBeFocused();
  await button(page, 'Delete card').click();
  await button(page, 'Delete').click();
  await expectCards(page, 'To do', ['milk', 'eggs']);
  await expect(button(page, 'eggs')).toBeFocused();
});

test('a card dropped back on itself, or beside itself, stays where it is', async ({ page }) => {
  await makeBoard(page);
  const box = await card(page, 'milk').boundingBox();
  if (!box) throw new Error('no card');
  // On itself, then in the gap just below it.
  for (const y of [box.y + 30, box.y + box.height + 3]) {
    await page.mouse.move(box.x + 60, box.y + 15);
    await page.mouse.down();
    await page.mouse.move(box.x + 80, box.y + box.height + 60, { steps: 5 });
    await page.mouse.move(box.x + 60, y, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator('[data-dragging]')).toHaveCount(0);
    await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
  }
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
  await quickAdd(page, 'Add card to Shop', 'cheese');
  await expect(page.getByText('Not saved: new “cheese”. A list can hold 500 at most.')).toBeVisible();
  await expect(field(page, 'Add card to Shop')).toHaveValue('cheese');
  await expect(list(page, 'Shop').getByRole('listitem')).toHaveCount(0);
});

test('changes made while the connection is down are kept, and all sent by Try again', async ({ page }) => {
  await makeBoard(page);
  await page.route('**/api/**', (route) => route.abort());
  for (const title of ['cheese', 'jam', 'tea']) await quickAdd(page, 'Add card to Shop', title);
  await status(page, 'milk').selectOption('done');
  await expect(page.getByText('4 changes are not saved yet.')).toBeVisible();
  // Going elsewhere in the app and back loses nothing, and logging out waits.
  await page.getByRole('link', { name: 'Account' }).click();
  await button(page, 'Log out').click();
  await expect(page.getByText('Some changes are not saved yet.')).toBeVisible();
  await page.goBack();
  await expectCards(page, 'Shop', ['cheese', 'jam', 'tea']);
  await page.unroute('**/api/**');
  // The status was changed last, so it is sent last.
  await settled(page, () => button(page, 'Try again').click(), '/api/cards/');
  await page.reload();
  await expectCards(page, 'Shop', ['cheese', 'jam', 'tea']);
  await expect(status(page, 'milk')).toHaveValue('done');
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
  await expect(page.getByText('Board not found.')).toBeVisible();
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

test('a card whose answer was lost is not made twice by Try again', async ({ page }) => {
  await makeBoard(page);
  await page.route('**/api/lists/*/cards', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await quickAdd(page, 'Add card to Shop', 'cheese');
  await expect(page.getByText('1 change is not saved yet.')).toBeVisible();
  await page.unroute('**/api/lists/*/cards');
  await settled(page, () => button(page, 'Try again').click(), '/cards');
  await page.reload();
  await expectCards(page, 'Shop', ['cheese']);
});

test('a link to a board opens it after logging in', async ({ page }) => {
  await makeBoard(page);
  const address = page.url();
  await page.getByRole('link', { name: 'Account' }).click();
  await button(page, 'Log out').click();
  await expect(heading(page, 'Log in')).toBeVisible();
  await page.goto(address);
  await field(page, 'Email').fill('ada@example.org');
  await field(page, 'Password').fill(PASSWORD);
  await button(page, 'Log in').click();
  await expect(heading(page, 'Home')).toBeVisible();
});

test('unsent changes survive a log-out in another tab, and go out when the same person is back', async ({ page }) => {
  await makeBoard(page);
  const address = page.url();
  const other = await page.context().newPage();
  await other.goto(`${server.origin}/account`);
  await page.route('**/api/**', (route) => route.abort());
  await quickAdd(page, 'Add card to Shop', 'cheese');
  await expect(page.getByText('1 change is not saved yet.')).toBeVisible();
  await button(other, 'Log out').click();
  await expect(heading(page, 'Log in')).toBeVisible();
  await page.unroute('**/api/**');
  await field(page, 'Email').fill('ada@example.org');
  await field(page, 'Password').fill(PASSWORD);
  await settled(page, () => button(page, 'Log in').click(), '/cards');
  await other.goto(address);
  await expectCards(other, 'Shop', ['cheese']);
});

test('a delete whose answer was lost is taken as done by Try again', async ({ page }) => {
  await makeBoard(page);
  await page.route('**/api/cards/*', async (route) => {
    // Opening the card reads it first.
    if (route.request().method() !== 'DELETE') return route.continue();
    await route.fetch();
    return route.abort();
  });
  await button(page, 'bread').click();
  await button(page, 'Delete card').click();
  await button(page, 'Delete').click();
  await expect(page.getByText('1 change is not saved yet.')).toBeVisible();
  await page.unroute('**/api/cards/*');
  await button(page, 'Try again').click();
  await expect(page.getByText('not saved yet')).toBeHidden();
  await expect(page.getByText('Not saved:')).toBeHidden();
  await expectCards(page, 'To do', ['milk', 'eggs']);
});

test('Undo pressed twice undoes once', async ({ page }) => {
  await makeBoard(page);
  await settled(page, () => status(page, 'milk').selectOption('done'), '/api/cards/');
  await expect(button(page, 'Undo')).toBeVisible();
  // In a text field Ctrl+Z undoes typing.
  await status(page, 'milk').focus();
  let sent = 0;
  await page.route('**/api/cards/*', async (route) => {
    sent++;
    // Slow, so that the second press comes before the first is saved.
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.continue();
  });
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(page.getByText('Undone.')).toBeVisible();
  await settled(page, () => status(page, 'bread').selectOption('done'), '/api/cards/');
  await expect(status(page, 'milk')).toHaveValue('waiting');
  expect(sent).toBe(2);
});

test('the menu of a card moves and deletes it, by mouse and by keyboard', async ({ page }) => {
  await makeBoard(page);
  await button(page, 'Actions for bread').click();
  await page.getByRole('menuitem', { name: 'Move to Shop' }).click();
  await expectCards(page, 'Shop', ['bread']);
  await expect(button(page, 'bread')).toBeFocused();

  const menu = button(page, 'Actions for milk');
  await menu.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Open' })).toBeFocused();
  await checkAccessible(page);
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('menuitem', { name: 'Delete card' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await expect(page.getByRole('menuitem')).toHaveCount(0);

  await menu.press('Enter');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Delete card “milk”? This cannot be undone.')).toBeVisible();
  await button(page, 'Cancel').click();
  await expectCards(page, 'To do', ['milk', 'eggs']);
  await menu.click();
  await page.getByRole('menuitem', { name: 'Delete card' }).click();
  await button(page, 'Delete').click();
  await expectCards(page, 'To do', ['eggs']);
});

test('the side panel leads to each board and says which one is open', async ({ page }) => {
  await makeBoard(page);
  const panel = page.getByRole('navigation', { name: 'Boards' });
  await expect(panel.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  await panel.getByRole('link', { name: 'All boards' }).click();
  await expect(heading(page, 'Boards')).toBeVisible();
  await panel.getByRole('link', { name: 'Home' }).click();
  await expect(heading(page, 'Home')).toBeVisible();
});

test('adding with the button leaves the focus where the next title is typed', async ({ page }) => {
  await makeBoard(page);
  const next = field(page, 'Add card to Shop');
  await next.fill('jam');
  await page.keyboard.press('Tab');
  await expect(list(page, 'Shop').getByRole('button', { name: 'Add card' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expectCards(page, 'Shop', ['jam']);
  await expect(next).toBeFocused();
});

test('a new board title shows in the side panel at once', async ({ page }) => {
  await makeBoard(page);
  await button(page, 'Board settings').click();
  await field(page, 'Title').fill('House');
  await button(page, 'Save').click();
  await expect(page.getByRole('navigation', { name: 'Boards' }).getByRole('link', { name: 'House' })).toBeVisible();
});

test('on a phone on its side the board has room, and the page scrolls to the rest', async ({ page }) => {
  await makeBoard(page);
  await page.setViewportSize({ width: 640, height: 360 });
  const cards = list(page, 'To do').getByRole('list');
  expect(await cards.evaluate((ul) => ul.scrollHeight - ul.clientHeight)).toBeLessThanOrEqual(1);
  await field(page, 'Add card to To do').scrollIntoViewIfNeeded();
  await expect(field(page, 'Add card to To do')).toBeInViewport();
  await checkAccessible(page);
});
