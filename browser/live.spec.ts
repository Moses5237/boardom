import { expect, test } from '@playwright/test';
import type { Page, WebSocketRoute } from '@playwright/test';
import {
  button,
  card,
  checkAccessible,
  expectCards,
  field,
  heading,
  invite,
  list,
  makeBoard,
  quickAdd,
  signUp,
  status,
} from './pages.ts';
import { startServer } from './server.ts';

// Two people on one board, neither of whom reloads.

let server: Awaited<ReturnType<typeof startServer>>;
let bob: Page;
/** Bob's connections, to break. */
let lines: WebSocketRoute[];
let blocked: boolean;

test.beforeEach(async ({ page, browser }) => {
  server = await startServer();
  await signUp(page, server);
  await makeBoard(page);
  bob = await (await browser.newContext()).newPage();
  [lines, blocked] = [[], false];
  await bob.routeWebSocket(/\/api\/live$/, (line) => {
    if (blocked) {
      void line.close();
      return;
    }
    line.connectToServer();
    lines.push(line);
  });
  await signUp(bob, server, undefined, 'Bob');
});
test.afterEach(async () => {
  await bob.context().close();
  await server.stop();
});

/** Bob joins, without reloading: the invite shows by itself. */
async function bobJoins(page: Page, role: 'Can edit' | 'Can view' = 'Can edit'): Promise<void> {
  await invite(page, role);
  await button(page, 'Close').click();
  await button(bob, 'Join Home').click();
  await expect(heading(bob, 'Home')).toBeVisible();
  await expectCards(bob, 'To do', ['milk', 'bread', 'eggs']);
}
const bell = (who: Page) => who.getByRole('button', { name: /^Notifications/ });
const comments = (who: Page) => who.getByRole('region', { name: 'Comments' });

test('an invite, and what each does on the board, shows for the other at once', async ({ page }) => {
  await bobJoins(page);
  await expect(bell(page)).toHaveAccessibleName('Notifications 1 new');
  await quickAdd(page, 'Add card to To do', 'tea');
  await expectCards(bob, 'To do', ['milk', 'bread', 'eggs', 'tea']);
  await status(bob, 'milk').selectOption('done');
  await expect(status(page, 'milk')).toHaveValue('done');
  await button(page, 'Actions for milk').click();
  await page.getByRole('menuitem', { name: 'Move to Shop' }).click();
  await expectCards(bob, 'Shop', ['milk']);
  await quickAdd(bob, 'Add list', 'Later');
  await expect(list(page, 'Later')).toBeVisible();
  // His own changes are not done twice when the news of them comes back.
  await expectCards(bob, 'Shop', ['milk']);
  await expect(list(bob, 'Later')).toHaveCount(1);
});

test('an open card stays up to date, and what is typed there stays', async ({ page }) => {
  await bobJoins(page);
  await button(page, 'milk').click();
  await button(bob, 'milk').click();
  await field(bob, 'New comment').fill('Half written');
  await page.getByRole('checkbox', { name: 'Bob' }).check();
  await expect(bob.getByRole('checkbox', { name: 'Bob' })).toBeChecked();
  await expect(bell(bob)).toHaveAccessibleName('Notifications 1 new');
  await page.getByRole('textbox', { name: 'Add item' }).fill('Two litres');
  await page.getByRole('textbox', { name: 'Add item' }).press('Enter');
  await expect(bob.getByRole('checkbox', { name: 'Two litres' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Description' }).fill('The blue one');
  await button(page, 'Save description').click();
  await expect(bob.getByRole('textbox', { name: 'Description' })).toHaveValue('The blue one');
  await field(page, 'New comment').fill('Any brand');
  await button(page, 'Add comment').click();
  await expect(comments(bob).getByText('Any brand')).toBeVisible();
  await button(bob, 'Add comment').click();
  await expect(comments(page).getByRole('listitem')).toHaveCount(2);
  await expect(comments(bob).getByRole('listitem')).toHaveCount(2);
  await expect(comments(page).getByText('Half written')).toBeVisible();
});

test('when someone deletes the open card, it says so and keeps what was typed', async ({ page }) => {
  await bobJoins(page);
  await button(bob, 'milk').click();
  await field(bob, 'New comment').fill('Half written');
  await button(page, 'Actions for milk').click();
  await page.getByRole('menuitem', { name: 'Delete card' }).click();
  await button(page, 'Delete').click();
  const gone = bob.getByRole('dialog', { name: 'milk' });
  await expect(gone.getByText('This card was deleted')).toBeVisible();
  await expect(gone.getByText('Half written')).toBeVisible();
  await checkAccessible(bob);
  await gone.getByRole('button', { name: 'Close' }).click();
  await expect(gone).toHaveCount(0);
  await expectCards(bob, 'To do', ['bread', 'eggs']);
  // Deleting it oneself says nothing of the kind.
  await button(page, 'bread').click();
  await button(page, 'Delete card').click();
  await button(page, 'Delete').last().click();
  await expectCards(page, 'To do', ['eggs']);
  await expect(page.getByText('This card was deleted')).toHaveCount(0);
});

test('after a break both have the same board again; without a live line it says so', async ({ page }) => {
  await bobJoins(page);
  blocked = true;
  await lines.at(-1)?.close();
  await quickAdd(page, 'Add card to To do', 'tea');
  await expect(card(page, 'tea')).toBeVisible();
  await expect(bob.getByText('Changes by others show once a minute')).toBeVisible({ timeout: 15_000 });
  await expectCards(bob, 'To do', ['milk', 'bread', 'eggs']);
  // He can still work.
  await quickAdd(bob, 'Add card to To do', 'jam');
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs', 'tea', 'jam']);
  blocked = false;
  await bob.evaluate(() => window.dispatchEvent(new Event('online')));
  await expectCards(bob, 'To do', ['milk', 'bread', 'eggs', 'tea', 'jam']);
  await expect(bob.getByText('Changes by others show once a minute')).toHaveCount(0);
});

test('someone removed loses the board at once; a new role counts at once', async ({ page }) => {
  await bobJoins(page);
  await button(page, 'Members').click();
  await field(page, 'Role of Bob').selectOption('Can view');
  await expect(bob.getByText('View only')).toBeVisible();
  await expect(field(bob, 'Add list')).toHaveCount(0);
  await button(page, 'Remove Bob').click();
  await button(page, 'Remove').last().click();
  await expect(bob.getByText('Board not found')).toBeVisible();
  await expect(bob.getByRole('navigation').getByRole('link', { name: 'Home' })).toHaveCount(0);
});

test('logging out everywhere logs out the other browser at once', async ({ page, browser }) => {
  const phone = await (await browser.newContext()).newPage();
  await phone.goto(`${server.origin}/login`);
  await field(phone, 'Email').fill('ada@example.org');
  await field(phone, 'Password').fill('correct horse battery');
  await button(phone, 'Log in').click();
  await expect(heading(phone, 'Boards')).toBeVisible();
  await page.goto(`${server.origin}/account`);
  await button(page, 'Log out everywhere').click();
  await expect(heading(phone, 'Log in')).toBeVisible();
  await phone.context().close();
});

test('the focus goes along when someone else moves the card it is on', async ({ page }) => {
  await bobJoins(page);
  await button(bob, 'milk').focus();
  await button(page, 'Actions for milk').click();
  await page.getByRole('menuitem', { name: 'Move to Shop' }).click();
  await expectCards(bob, 'Shop', ['milk']);
  await expect(button(bob, 'milk')).toBeFocused();
});

test('typing on an open card goes on while someone else changes that card', async ({ page }) => {
  await bobJoins(page);
  await button(page, 'milk').click();
  await button(bob, 'milk').click();
  const item = bob.getByRole('textbox', { name: 'Add item' });
  await item.click();
  await bob.keyboard.type('Two ');
  for (const title of ['one', 'two', 'three']) await quickAdd(page, 'Add item', title);
  await expect(bob.getByRole('region', { name: 'Checklist' }).getByRole('checkbox')).toHaveCount(3);
  await bob.keyboard.type('litres');
  await expect(item).toHaveValue('Two litres');
  await expect(item).toBeFocused();
  // A newer description shows beside what he typed.
  await bob.getByRole('textbox', { name: 'Description' }).fill('mine');
  await page.getByRole('textbox', { name: 'Description' }).fill('theirs');
  await button(page, 'Save description').click();
  await expect(bob.getByRole('alert').filter({ hasText: 'Someone changed this' })).toContainText('theirs');
  await expect(bob.getByRole('textbox', { name: 'Description' })).toHaveValue('mine');
});

test('a card deleted during a break still shows what was typed on it', async ({ page }) => {
  await bobJoins(page);
  await button(bob, 'milk').click();
  await field(bob, 'New comment').fill('Half written');
  blocked = true;
  await lines.at(-1)?.close();
  await button(page, 'Actions for milk').click();
  await page.getByRole('menuitem', { name: 'Delete card' }).click();
  await button(page, 'Delete').click();
  await expectCards(page, 'To do', ['bread', 'eggs']);
  blocked = false;
  await bob.evaluate(() => window.dispatchEvent(new Event('online')));
  const gone = bob.getByRole('dialog', { name: 'milk' });
  await expect(gone.getByText('This card was deleted')).toBeVisible();
  await expect(gone.getByText('Half written')).toBeVisible();
  await button(bob, 'Close').click();
  await expect(gone).toHaveCount(0);
  // The browser says that the window closed a moment after it is off the page.
  await expect.poll(() => bob.evaluate(() => Object.keys(sessionStorage).length)).toBe(0);
});

test('when someone deletes the list, what was typed there is not lost without a word', async ({ page }) => {
  await bobJoins(page);
  await field(bob, 'Add card to Shop').click();
  await bob.keyboard.type('cheese');
  await button(page, 'Settings for list Shop').click();
  await button(page, 'Delete list').click();
  await button(page, 'Delete').click();
  await expect(bob.getByText('Not saved: new “cheese”. That list was deleted')).toBeVisible();
  await expect(heading(bob, 'Home')).toBeFocused();
});

test('when someone deletes a comment that is being changed, the text and the focus stay on the card', async ({
  page,
}) => {
  await bobJoins(page);
  await button(bob, 'milk').click();
  await field(bob, 'New comment').fill('first');
  await button(bob, 'Add comment').click();
  await comments(bob)
    .getByRole('button', { name: /^Actions/ })
    .click();
  await bob.getByRole('menuitem', { name: 'Edit' }).click();
  await field(bob, 'Edit comment').fill('first, changed');
  await button(page, 'milk').click();
  await comments(page)
    .getByRole('button', { name: /^Actions/ })
    .click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await button(page, 'Delete').last().click();
  await expect(comments(bob).getByRole('listitem')).toHaveCount(0);
  await expect(comments(bob).getByText('first, changed')).toBeVisible();
  await expect(comments(bob).getByRole('heading', { name: 'Comments' })).toBeFocused();
});

test('what the other changes leaves a filter at once, also while it is open, and the focus is kept', async ({
  page,
}) => {
  await bobJoins(page);
  await field(page, 'Filter by status').selectOption('Waiting');
  await button(page, 'bread').click();
  await status(bob, 'bread').selectOption('done');
  await expectCards(page, 'To do', ['milk', 'eggs']);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(heading(page, 'Home')).toBeFocused();
  await status(bob, 'bread').selectOption('waiting');
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
  // Gone and back while its window is open: it is another button now.
  await button(page, 'bread').click();
  await status(bob, 'bread').selectOption('done');
  await expectCards(page, 'To do', ['milk', 'eggs']);
  await status(bob, 'bread').selectOption('waiting');
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
  await page.keyboard.press('Escape');
  await expect(button(page, 'bread')).toBeFocused();
});

test('a filter by someone who leaves the board is off, also when they come back', async ({ page }) => {
  await bobJoins(page);
  const filter = field(page, 'Filter by person');
  await filter.selectOption('Bob');
  await expectCards(page, 'To do', []);
  await button(page, 'Members').click();
  await button(page, 'Remove Bob').click();
  await button(page, 'Remove').click();
  await expect(button(page, 'Remove Bob')).toHaveCount(0);
  await button(page, 'Close').click();
  await expect(filter).toHaveCount(0);
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
  // Where invites show.
  await bob.getByRole('link', { name: 'All boards' }).click();
  await bobJoins(page);
  await expect(filter).toHaveValue('');
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
});
