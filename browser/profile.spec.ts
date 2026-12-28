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

const pickAny = async (page: Page) => {
  await pick(page, 'me.png', 'image/png', await page.screenshot());
};

test('when the answer is lost, the page still shows what was saved', async ({ page }) => {
  await page.goto(`${server.origin}/account`);
  await page.route('**/api/account/picture', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await pickAny(page);
  await expect(page.getByText('No connection')).toBeVisible();
  await expect(button(page, 'Remove picture')).toBeVisible();
  await expect.poll(() => widths(page)).toEqual([256, 256]);
});

test('removing a picture leaves the focus with someone who types on', async ({ page }) => {
  await page.goto(`${server.origin}/account`);
  await pickAny(page);
  await expect(page.getByText('Picture saved')).toBeVisible();
  let answer: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/account/picture', async (route) => {
    await held;
    await route.continue();
  });
  await button(page, 'Remove picture').click();
  await field(page, 'Status').pressSequentially('Aw');
  answer();
  await expect(page.getByText('Picture removed')).toBeVisible();
  await expect(field(page, 'Status')).toBeFocused();
  await page.keyboard.type('ay');
  await expect(field(page, 'Status')).toHaveValue('Away');
});

test('another tab follows, without losing what is typed there', async ({ page, context }) => {
  await page.goto(`${server.origin}/account`);
  const other = await context.newPage();
  await other.goto(`${server.origin}/account`);
  await pickAny(page);
  await field(page, 'Status').fill('Away');
  await button(page, 'Save').click();
  await expect(field(other, 'Status')).toHaveValue('Away');
  await expect.poll(() => widths(other)).toEqual([256, 256]);
  await field(other, 'Status').fill('Back on');
  await field(page, 'Status').fill('Here');
  await button(page, 'Save').click();
  await button(page, 'Remove picture').click();
  await expect(button(other, 'Remove picture')).toHaveCount(0);
  await expect(field(other, 'Status')).toHaveValue('Back on');
});

test('a picture never goes to someone else who logs in meanwhile', async ({ page, context }) => {
  // Making it small takes until the other tab says so.
  await page.addInitScript(() => {
    const real = window.createImageBitmap.bind(window);
    window.createImageBitmap = async (file: ImageBitmapSource) => {
      await new Promise((resolve) => {
        window.addEventListener('test-go', resolve);
      });
      return real(file);
    };
  });
  await page.goto(`${server.origin}/account`);
  await expect(button(page, 'Add picture')).toBeVisible();
  let sent = 0;
  page.on('request', (r) => (sent += r.method() === 'PUT' ? 1 : 0));
  await pickAny(page);
  const other = await context.newPage();
  await other.goto(`${server.origin}/account`);
  await button(other, 'Log out').click();
  await signUp(other, server, undefined, 'Carol');
  await expect(page.getByRole('link', { name: 'Account: Carol' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('test-go')));
  // Longer than sending it would take.
  await page.waitForTimeout(1500);
  expect(sent).toBe(0);
  await other.goto(`${server.origin}/account`);
  await expect(button(other, 'Add picture')).toBeVisible();
});
