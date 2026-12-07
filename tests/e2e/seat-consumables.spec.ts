import { expect, test, type Browser } from '@playwright/test';
import { DateTime } from 'luxon';
import { creds, failOnPageErrors } from './helpers';

/**
 * Task M5: «مستهلكات المقاعد». The owner opens Inventory → Seat consumables, sees the
 * seats × hours table, presses «إضافة» and in one popup assigns two hair dryers
 * (Devices tab) and issues nail polish (Products tab) to «كرسي 1» for 10:00–11:00.
 * The table shows them in the 10:00 cell; a second seat cannot take a dryer then;
 * returning the polish to stock works from the day log.
 */
test.use({ viewport: { width: 1280, height: 900 } });
test.describe.configure({ mode: 'serial' });

const DATE = DateTime.now().setZone('Asia/Riyadh').plus({ days: 33 }).toISODate()!;

async function signedIn(browser: Browser, baseURL: string, email: string, next: string) {
  const ctx = await browser.newContext({ locale: 'en-US' });
  await ctx.addCookies([{ name: 'luma_locale', value: 'en', url: baseURL }]);
  const page = await ctx.newPage();
  await page.goto(`/auth/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Email or mobile number').fill(email);
  await page.getByLabel('Password').fill(creds()[email]!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((u) => u.pathname === next.split('?')[0]);
  return page;
}

test('assign devices and issue products to a seat for a time window', async ({ browser, baseURL }) => {
  const page = await signedIn(browser, baseURL!, 'owner@noura.demo', '/app/noura-salon/inventory?tab=seats');
  const noErrors = failOnPageErrors(page);
  const tab = page.getByTestId('seats-tab');
  await expect(page.getByRole('tab', { name: 'Seat consumables' })).toHaveAttribute('aria-selected', 'true');
  await tab.getByLabel('Date').fill(DATE);
  const grid = tab.getByTestId('seats-grid');
  await expect(grid).toBeVisible();
  await expect(grid.getByTestId('seat-row-كرسي 1')).toBeVisible();
  await expect(grid.getByTestId('seat-row-كرسي 2')).toBeVisible();
  // Devices are not seats.
  await expect(grid.getByTestId('seat-row-سشوار 1')).toHaveCount(0);

  await tab.getByRole('button', { name: 'Add', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: 'Add to a seat' });
  await dlg.getByLabel(/^Seat/).selectOption({ label: 'كرسي 1' });
  await dlg.getByLabel(/^From/).fill('10:00');
  await dlg.getByLabel(/^To/).fill('11:00');
  await dlg.getByLabel('Used by', { exact: true }).selectOption({ label: 'Sara' });
  // Devices tab: two hair dryers.
  await dlg.getByLabel('Device type', { exact: true }).selectOption({ label: 'Hair dryer (2 units)' });
  await dlg.getByLabel('Count', { exact: true }).fill('2');
  // Products tab: 5 ml of nail polish, with its estimated cost.
  await dlg.getByRole('tab', { name: /Products/ }).click();
  await dlg.getByRole('button', { name: 'Add a product' }).click();
  await dlg.getByLabel('Product', { exact: true }).selectOption({ label: 'طلاء أظافر (مادة تشغيل)' });
  await dlg.getByLabel('Quantity', { exact: true }).fill('5');
  await expect(dlg.getByText(/In stock:/)).toBeVisible();
  await expect(dlg.getByTestId('seat-add-summary')).toContainText('Devices: 2 · Products: 1');
  await expect(dlg.getByTestId('seat-add-summary')).toContainText('Estimated cost');
  await dlg.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Added to the seat.')).toBeVisible();

  const cell = grid.getByTestId('seat-cell-كرسي 1-10:00');
  await expect(cell.getByText('سشوار 1')).toBeVisible();
  await expect(cell.getByText('سشوار 2')).toBeVisible();
  await expect(cell.getByText(/طلاء أظافر/)).toBeVisible();
  await expect(grid.getByTestId('seat-row-كرسي 1')).toContainText('Devices: 2');

  // Chair 2 at 10:00 from its cell's «+»: both dryers are taken.
  await grid.getByRole('button', { name: 'Add to كرسي 2 at 10:00' }).click();
  const dlg2 = page.getByRole('dialog', { name: 'Add to a seat' });
  await dlg2.getByLabel('Device type', { exact: true }).selectOption({ label: 'Hair dryer (2 units)' });
  await dlg2.getByRole('button', { name: 'Save' }).click();
  await expect(dlg2.getByText('Not enough free devices in that window (free: 0).')).toBeVisible();
  await dlg2.getByRole('button', { name: 'Cancel' }).click();

  // Return the polish to stock from the day log.
  const log = tab.getByTestId('seat-usages');
  await log.getByRole('listitem').filter({ hasText: 'طلاء أظافر' }).getByRole('button', { name: 'Return to stock' }).click();
  const back = page.getByRole('dialog', { name: 'Return the product to stock?' });
  await back.getByLabel(/^Reason/).fill('Recorded by mistake');
  await back.getByRole('button', { name: 'Return to stock' }).click();
  await expect(page.getByText('Product returned to stock.')).toBeVisible();
  await expect(cell.getByText(/طلاء أظافر/)).toHaveCount(0);
  await expect(cell.getByText('سشوار 1')).toBeVisible();
  noErrors();
});
