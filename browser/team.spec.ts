import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import {
  button,
  card,
  checkAccessible,
  expectCards,
  field,
  heading,
  invite,
  join,
  makeBoard,
  settled,
  signUp,
  withoutLive,
} from './pages.ts';
import { startServer } from './server.ts';

// People on cards, comments and notifications.

let server: Awaited<ReturnType<typeof startServer>>;
let bob: Page;

/** Ada and Bob are both on Ada's board, and Ada has it open. */
test.beforeEach(async ({ page, browser }) => {
  server = await startServer();
  await signUp(page, server);
  await makeBoard(page);
  bob = await (await browser.newContext()).newPage();
  await signUp(bob, server, undefined, 'Bob');
  await invite(page, 'Can edit');
  await join(bob);
  await page.reload();
  await expectCards(page, 'To do', ['milk', 'bread', 'eggs']);
});
test.afterEach(async () => {
  await bob.context().close();
  await server.stop();
});

const openCard = async (who: Page, title: string) => {
  await button(who, title).click();
  await expect(who.getByRole('region', { name: 'Comments' })).toBeVisible();
};
const comments = (who: Page) => who.getByRole('region', { name: 'Comments' });
const bell = (who: Page) => who.getByRole('button', { name: /^Notifications/ });

async function addComment(who: Page, text: string): Promise<void> {
  await field(who, 'New comment').fill(text);
  await settled(who, () => button(who, 'Add comment').click(), '/comments');
  await expect(comments(who).getByRole('listitem').filter({ hasText: text })).toBeVisible();
}

test('someone put on a card is told, and the news leads to the card', async ({ page }) => {
  await openCard(page, 'milk');
  await settled(page, () => page.getByRole('checkbox', { name: 'Bob' }).check(), '/assignees/');
  await addComment(page, 'Two litres');
  await button(page, 'Close').click();
  await expect(card(page, 'milk')).toContainText('On this card: Bob');
  await expect(card(page, 'milk')).toContainText('1 comment');

  await bob.goto(server.origin);
  await expect(bell(bob)).toHaveAccessibleName('Notifications 2 new');
  await bell(bob).click();
  await expect(bob.getByText('Ada commented on “milk”')).toBeVisible();
  await expect(bob.getByText('New', { exact: true })).toHaveCount(2);
  await checkAccessible(bob);
  await bob.getByRole('link', { name: 'Ada added you to “milk”' }).click();
  await expect(bob.getByRole('dialog', { name: 'milk' })).toBeVisible();
  await expect(comments(bob).getByText('Two litres')).toBeVisible();
  await checkAccessible(bob);
  await button(bob, 'Close').click();
  await expect(button(bob, 'milk')).toBeFocused();
  await expect(bell(bob)).toHaveAccessibleName('Notifications');

  await openCard(page, 'milk');
  await settled(page, () => page.getByRole('checkbox', { name: 'Bob' }).uncheck(), '/assignees/');
  await button(page, 'Close').click();
  await expect(card(page, 'milk')).not.toContainText('On this card');
});

test('the way to a card that was deleted says so', async ({ page }) => {
  await openCard(page, 'milk');
  await settled(page, () => page.getByRole('checkbox', { name: 'Bob' }).check(), '/assignees/');
  await bob.goto(server.origin);
  await bell(bob).click();
  await expect(bob.getByRole('link', { name: 'Ada added you to “milk”' })).toBeVisible();
  await button(page, 'Delete card').click();
  await settled(page, () => button(page, 'Delete').click(), '/api/cards/');
  await bob.getByRole('link', { name: 'Ada added you to “milk”' }).click();
  await expect(heading(bob, 'Home')).toBeVisible();
  await expect(bob.getByText('Card not found')).toBeVisible();
});

test('people change and delete their own comments; an owner deletes any', async ({ page }) => {
  await openCard(bob, 'milk');
  await addComment(bob, 'full fat');
  await openCard(page, 'milk');
  await addComment(page, 'or half');
  await comments(page)
    .getByRole('button', { name: /^Actions for the comment by Bob/ })
    .click();
  await expect(page.getByRole('menuitem')).toHaveText([/Delete/]);
  await page.keyboard.press('Escape');

  await comments(bob)
    .getByRole('button', { name: /^Actions for the comment by Bob/ })
    .click();
  await bob.getByRole('menuitem', { name: 'Edit' }).click();
  await expect(field(bob, 'Edit comment')).toBeFocused();
  await field(bob, 'Edit comment').fill('skimmed');
  // What is typed is kept when the card closes.
  await button(bob, 'Close').click();
  await openCard(bob, 'milk');
  await expect(field(bob, 'Edit comment')).toHaveValue('skimmed');
  await checkAccessible(bob);
  await settled(bob, () => button(bob, 'Save comment').click(), '/api/comments/');
  await expect(comments(bob).getByText('· edited')).toBeVisible();
  await expect(comments(bob).getByText('or half')).toBeVisible();

  await comments(page)
    .getByRole('button', { name: /^Actions for the comment by Bob/ })
    .click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page
    .getByRole('dialog', { name: 'Delete comment' })
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await expect(comments(page).getByRole('listitem')).toHaveCount(1);
  await expect(comments(page).getByRole('button', { name: /^Actions for the comment by Ada/ })).toBeFocused();
  await button(page, 'Close').click();
  await expect(card(page, 'milk')).toContainText('1 comment');
});

test('a comment sent again after a lost answer is there once, and what was not sent is kept', async ({ page }) => {
  await openCard(page, 'milk');
  await page.route('**/comments', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    await route.fetch();
    return route.abort();
  });
  await field(page, 'New comment').fill('Two litres');
  await button(page, 'Add comment').click();
  await expect(comments(page).getByText('No connection')).toBeVisible();
  await page.unroute('**/comments');
  await addComment(page, 'Two litres');
  await expect(comments(page).getByRole('listitem')).toHaveCount(1);
  await expect(field(page, 'New comment')).toHaveValue('');

  await field(page, 'New comment').fill('and');
  await button(page, 'Close').click();
  await openCard(page, 'milk');
  await expect(field(page, 'New comment')).toHaveValue('and');
  await button(page, 'Close').click();
  await button(page, 'Members').click();
  await field(page, 'Role of Bob').selectOption('Can view');
  await expect(page.locator('.said')).toHaveText('Saved');
  await bob.reload();
  await openCard(bob, 'milk');
  await expect(comments(bob).getByText('Two litres')).toBeVisible();
  await expect(field(bob, 'New comment')).toHaveCount(0);
});

test('closing the card while a comment is sent, or losing the answer, makes no second one', async ({ page }) => {
  let hold: Promise<void> | null = null;
  let lose = false;
  await page.route('**/comments', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    await hold;
    return lose ? route.abort() : route.fulfill({ response });
  });
  let release = () => {};
  hold = new Promise((done) => (release = done));
  await openCard(page, 'milk');
  await field(page, 'New comment').fill('one');
  await button(page, 'Add comment').click();
  await button(page, 'Close').click();
  release();
  await expect(card(page, 'milk')).toContainText('1 comment');
  await openCard(page, 'milk');
  await expect(comments(page).getByRole('listitem')).toHaveCount(1);
  await expect(field(page, 'New comment')).toHaveValue('');

  lose = true;
  await field(page, 'New comment').fill('two');
  await button(page, 'Add comment').click();
  await expect(comments(page).getByText('No connection')).toBeVisible();
  lose = false;
  page.on('dialog', (dialog) => void dialog.accept());
  await page.reload();
  await openCard(page, 'milk');
  await expect(field(page, 'New comment')).toHaveValue('two');
  await button(page, 'Add comment').click();
  await expect(field(page, 'New comment')).toHaveValue('');
  await expect(comments(page).getByRole('listitem')).toHaveCount(2);
});

test('two comments can be changed at once, and what was typed for a deleted one stays', async ({ page }) => {
  await openCard(page, 'milk');
  await addComment(page, 'one');
  await addComment(page, 'two');
  const edit = async (text: string, next: string) => {
    const line = comments(page).getByRole('listitem').filter({ hasText: text });
    await line.getByRole('button', { name: /^Actions/ }).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    await field(page, 'Edit comment').last().fill(next);
  };
  await edit('one', 'one changed');
  await edit('two', 'two changed');
  await expect(field(page, 'Edit comment')).toHaveCount(2);

  // Typed on while it is saved: the form stays.
  let release = () => {};
  const hold = new Promise<void>((done) => (release = done));
  await page.route('**/api/comments/*', async (route) => {
    await hold;
    return route.continue();
  });
  await button(page, 'Save comment').last().click();
  await field(page, 'Edit comment').last().fill('two changed more');
  const saved = page.waitForResponse((r) => r.request().method() === 'PATCH');
  release();
  await saved;
  await expect(comments(page).getByText('· edited')).toBeVisible();
  await expect(field(page, 'Edit comment').last()).toHaveValue('two changed more');
  await page.unroute('**/api/comments/*');
  await button(page, 'Save comment').last().click();
  await expect(field(page, 'Edit comment')).toHaveCount(1);
  await expect(
    comments(page)
      .getByRole('button', { name: /^Actions/ })
      .last(),
  ).toBeFocused();

  // Deleted elsewhere.
  await button(page, 'Close').click();
  const other = await page.context().newPage();
  await other.goto(page.url());
  await openCard(other, 'milk');
  await comments(other)
    .getByRole('button', { name: /^Actions/ })
    .first()
    .click();
  await other.getByRole('menuitem', { name: 'Delete' }).click();
  await settled(
    other,
    () =>
      other
        .getByRole('dialog', { name: 'Delete comment' })
        .getByRole('button', { name: 'Delete', exact: true })
        .click(),
    '/api/comments/',
  );
  await openCard(page, 'milk');
  await expect(comments(page).getByText('Text you haven’t saved')).toBeVisible();
  await expect(comments(page).getByText('one changed')).toBeVisible();
});

test('after a lost answer, a change back to the first text is sent too', async ({ page }) => {
  await withoutLive(page);
  await openCard(page, 'milk');
  await addComment(page, 'first');
  const change = async (text: string) => {
    await field(page, 'Edit comment').fill(text);
    await button(page, 'Save comment').click();
  };
  const edit = async () => {
    await comments(page)
      .getByRole('button', { name: /^Actions/ })
      .click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
  };
  const loseAnswers = () =>
    page.route('**/api/comments/*', async (route) => {
      await route.fetch();
      return route.abort();
    });
  // Still no connection at Cancel: the page can't know, so Save sends what it shows.
  await loseAnswers();
  await page.route('**/comments?*', (route) => route.abort());
  await edit();
  await change('second');
  await expect(comments(page).getByText('No connection')).toBeVisible();
  await button(page, 'Cancel').click();
  await expect(comments(page).getByText('first')).toBeVisible();
  await expect(comments(page).getByText('No connection')).toBeVisible();
  // The warning stays until the server is reached; a second Cancel looks again.
  await edit();
  await button(page, 'Cancel').click();
  await expect(comments(page).getByText('No connection')).toBeVisible();
  await page.unroute('**/comments?*');
  await edit();
  await button(page, 'Cancel').click();
  await expect(comments(page).getByText('second')).toBeVisible();
  await expect(comments(page).getByText('No connection')).toHaveCount(0);

  await page.route('**/comments?*', (route) => route.abort());
  await edit();
  await change('first');
  await expect(comments(page).getByText('No connection')).toBeVisible();
  await button(page, 'Cancel').click();
  await expect(comments(page).getByText('second')).toBeVisible();
  // That look has failed: one that got through would show what the server has.
  await expect(comments(page).getByText('No connection')).toBeVisible();
  await page.unrouteAll();
  await edit();
  await settled(page, () => button(page, 'Save comment').click(), '/api/comments/');
  await expect(comments(page).getByText('No connection')).toHaveCount(0);
  await openCard(bob, 'milk');
  await expect(comments(bob).getByText('second')).toBeVisible();
  await button(bob, 'Close').click();

  await loseAnswers();
  await edit();
  await change('second');
  await expect(comments(page).getByText('No connection')).toBeVisible();
  // With a connection, Cancel shows what the server has.
  await button(page, 'Cancel').click();
  await expect(comments(page).getByText('second')).toBeVisible();

  await edit();
  await change('third');
  await expect(comments(page).getByText('No connection')).toBeVisible();
  await page.unroute('**/api/comments/*');
  await change('second');
  await expect(field(page, 'Edit comment')).toHaveCount(0);
  await openCard(bob, 'milk');
  await expect(comments(bob).getByText('second')).toBeVisible();
});

test('nothing that arrives late takes the focus from someone who types', async ({ page }) => {
  // A comment being changed opens again when the comments come.
  await openCard(page, 'milk');
  await addComment(page, 'one');
  await comments(page)
    .getByRole('button', { name: /^Actions/ })
    .click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  await field(page, 'Edit comment').fill('changed');
  await button(page, 'Close').click();
  let release = () => {};
  let hold = new Promise<void>((done) => (release = done));
  const late = async (route: Route) => {
    await hold;
    return route.continue();
  };
  await page.route('**/comments', late);
  await openCard(page, 'milk');
  await field(page, 'New comment').click();
  release();
  await expect(field(page, 'Edit comment')).toHaveValue('changed');
  await expect(field(page, 'New comment')).toBeFocused();
  await page.unroute('**/comments');
  await settled(page, () => page.getByRole('checkbox', { name: 'Bob' }).check(), '/assignees/');

  // The boards in the side panel come after a card was closed that a notification had opened.
  hold = new Promise<void>((done) => (release = done));
  await bob.route((url) => url.pathname === '/api/boards', late);
  await bob.reload();
  await bell(bob).click();
  await bob.getByRole('link', { name: 'Ada added you to “milk”' }).click();
  await expect(bob.getByRole('dialog', { name: 'milk' })).toBeVisible();
  await button(bob, 'Close').click();
  await expect(button(bob, 'milk')).toBeFocused();
  await field(bob, 'Add card to To do').click();
  const boards = bob.waitForResponse((r) => new URL(r.url()).pathname === '/api/boards');
  release();
  await boards;
  await bob.keyboard.type('butter', { delay: 40 });
  await expect(field(bob, 'Add card to To do')).toHaveValue('butter');
});

test('Back closes a card that a notification opened', async ({ page }) => {
  await openCard(page, 'milk');
  await settled(page, () => page.getByRole('checkbox', { name: 'Bob' }).check(), '/assignees/');
  await expect(heading(bob, 'Home')).toBeVisible();
  await bob.reload();
  await bell(bob).click();
  await bob.getByRole('link', { name: 'Ada added you to “milk”' }).click();
  await expect(bob.getByRole('dialog', { name: 'milk' })).toBeVisible();
  await bob.goBack();
  await expect(bob.getByRole('dialog')).toHaveCount(0);
  await expect(button(bob, 'milk')).toBeFocused();
});

test('older comments come a page at a time', async ({ page }) => {
  await openCard(page, 'milk');
  for (let n = 1; n <= 52; n++) {
    await field(page, 'New comment').fill(`number ${n}.`);
    await settled(page, () => button(page, 'Add comment').click(), '/comments');
    await expect(field(page, 'New comment')).toHaveValue('');
  }
  await button(page, 'Close').click();
  await openCard(page, 'milk');
  await expect(comments(page).getByRole('listitem')).toHaveCount(50);
  await expect(comments(page).getByText('number 2.')).toHaveCount(0);
  await button(page, 'Show older').click();
  await expect(comments(page).getByRole('listitem')).toHaveCount(52);
  await expect(comments(page).getByRole('listitem').first()).toContainText('number 1.');
  await expect(button(page, 'Show older')).toHaveCount(0);
});

test('on a small phone the bell is in the bar, and a card with people and comments fits', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(bell(page)).toBeInViewport();
  await openCard(page, 'milk');
  await page.getByRole('checkbox', { name: 'Ada' }).check();
  await addComment(page, 'Averyveryverylongwordwithoutanyspacesinitthatgoesonandonandonforever');
  // Not half under the head that stays in place: a rule about the size of buttons minds that.
  await page.getByRole('dialog').evaluate((dialog) => {
    dialog.scrollTop = 0;
  });
  await checkAccessible(page);
});
