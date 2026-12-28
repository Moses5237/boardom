import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { button, card, checkAccessible, expectCards, field, invite, join, makeBoard, signUp } from './pages.ts';
import { startServer } from './server.ts';

// A person's picture and status, and where others see them.

let server: Awaited<ReturnType<typeof startServer>>;
let bob: Page;

test.beforeEach(async ({ page, browser }) => {
  server = await startServer();
  await signUp(page, server);
  await makeBoard(page);
  bob = await (await browser.newContext()).newPage();
  await signUp(bob, server, undefined, 'Bob');
  await invite(page, 'Can edit');
  await button(page, 'Close').click();
  await join(bob);
  await expectCards(bob, 'To do', ['milk', 'bread', 'eggs']);
});
test.afterEach(async () => {
  await bob.context().close();
  await server.stop();
});

const shots = process.env['SHOTS'];
const look = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};
const pick = async (page: Page, name: string, mimeType: string, buffer: Buffer) => {
  await page.locator('input[type=file]').setInputFiles({ name, mimeType, buffer });
};
/** The width each picture has once it is loaded, wherever it is on the page. */
const widths = (page: Page) =>
  page.locator('.avatar img').evaluateAll((all) => all.map((img) => (img as HTMLImageElement).naturalWidth));

test('a picture and a status are saved, and show at once for others on the board', async ({ page }) => {
  await page.getByRole('link', { name: /^Account/ }).click();
  await expect(button(page, 'Remove picture')).toHaveCount(0);
  // Any picture will do: wide, and a PNG.
  await pick(page, 'me.png', 'image/png', await page.screenshot());
  await expect(page.getByText('Picture saved')).toBeVisible();
  await expect.poll(() => widths(page)).toEqual([256, 256]);
  await field(page, 'Status').fill(' On holiday until Monday ');
  await button(page, 'Save').click();
  await expect(page.getByText('Status saved')).toBeVisible();
  await checkAccessible(page);
  await look(page, 'account');

  await expect.poll(() => widths(bob)).toEqual([256]);
  await button(bob, 'Members').click();
  await expect(bob.getByRole('dialog').getByText('On holiday until Monday')).toBeVisible();
  await checkAccessible(bob);
  await look(bob, 'members');
  await button(bob, 'Close').click();
  await card(bob, 'milk').getByRole('button', { name: 'milk', exact: true }).click();
  await bob.getByRole('checkbox', { name: /^Ada/ }).check();
  await look(bob, 'card');
  await button(bob, 'Close').click();
  await expect(card(bob, 'milk').locator('.avatar img')).toHaveCount(1);

  await page.reload();
  await expect(field(page, 'Status')).toHaveValue('On holiday until Monday');
  await button(page, 'Remove picture').click();
  await expect(page.getByText('Picture removed')).toBeVisible();
  await expect(button(page, 'Add picture')).toBeFocused();
  await expect(page.locator('.avatar img')).toHaveCount(0);
  await expect(bob.locator('.avatar img')).toHaveCount(0);
  await field(page, 'Status').fill('');
  await button(page, 'Save').click();
  await expect(page.getByText('Status saved')).toBeVisible();
  await button(bob, 'Members').click();
  await expect(bob.getByText('On holiday until Monday')).toHaveCount(0);
});

test('a file that is no picture says so, and the picture that was there stays', async ({ page }) => {
  await page.goto(`${server.origin}/account`);
  await pick(page, 'me.png', 'image/png', await page.screenshot());
  await expect(button(page, 'Change picture')).toBeVisible();
  await pick(page, 'notes.png', 'image/png', Buffer.from('not a picture'));
  await expect(page.getByText('Couldn’t read that picture. Choose a JPEG or PNG.')).toBeVisible();
  await expect.poll(() => widths(page)).toEqual([256, 256]);
});

test('initials show in place of a picture that cannot be loaded', async ({ page }) => {
  await page.goto(`${server.origin}/account`);
  await page.route('**/api/pictures/*', (route) => route.abort());
  await pick(page, 'me.png', 'image/png', await page.screenshot());
  await expect(page.getByText('Picture saved')).toBeVisible();
  await expect(page.locator('.person .avatar')).toHaveText('A');
});
