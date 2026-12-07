import { expect, test, type Browser } from '@playwright/test';
import { creds, failOnPageErrors } from './helpers';

/**
 * Task N4: each member customises her own dashboard — remove, add, reorder, resize
 * and change a widget's form — saves it, finds it again after a reload, and can
 * restore the default for her role. The receptionist's default carries no money.
 */
test.use({ viewport: { width: 1280, height: 900 } });
test.describe.configure({ mode: 'serial' });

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

test('the owner customises her dashboard and restores the default', async ({ browser, baseURL }) => {
  const page = await signedIn(browser, baseURL!, 'owner@noura.demo', '/app/noura-salon');
  const noErrors = failOnPageErrors(page);
  const grid = page.getByTestId('dashboard-grid');
  await expect(grid.getByTestId('widget-finance-structure')).toBeVisible();
  await expect(grid.getByTestId('widget-kpi-occupancy')).toBeVisible();
  const ids = async () => grid.locator(':scope > li').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  const before = await ids();

  await page.getByRole('button', { name: 'Customize dashboard' }).click();
  await page.getByRole('button', { name: 'Remove Occupancy' }).click();
  await expect(grid.getByTestId('widget-kpi-occupancy')).toHaveCount(0);
  await page.getByLabel('Display form of Revenue by policy category (this month)').selectOption('bar');
  await page.getByLabel('Size of Revenue by policy category (this month)').selectOption('xl');
  await page.getByRole('button', { name: 'Move Revenue by policy category (this month) earlier' }).click();
  await page.getByRole('button', { name: 'Add widget' }).click();
  await page.getByRole('dialog', { name: 'Add a widget to the dashboard' }).getByRole('button', { name: 'Add Revenue by policy category (this month)' }).click();
  await expect(grid.locator('[data-type="finance.structure"]')).toHaveCount(2);
  await page.getByRole('button', { name: 'Save layout' }).click();
  await expect(page.getByText('Your dashboard was saved.')).toBeVisible();

  await page.reload();
  const fs = grid.getByTestId('widget-finance-structure');
  await expect(fs).toHaveAttribute('data-view', 'bar');
  await expect(fs).toHaveAttribute('data-size', 'xl');
  await expect(fs.getByTestId('widget-chart-structure')).toHaveAttribute('data-kind', 'bar');
  await expect(grid.getByTestId('widget-kpi-occupancy')).toHaveCount(0);
  await expect(grid.getByTestId('widget-finance-structure-2')).toHaveAttribute('data-view', 'donut');
  const after = await ids();
  const kept = before.filter((x) => x !== 'widget-kpi-occupancy');
  expect(after.indexOf('widget-finance-structure')).toBe(kept.indexOf('widget-finance-structure') - 1);
  expect(after.at(-1)).toBe('widget-finance-structure-2');

  await page.getByRole('button', { name: 'Customize dashboard' }).click();
  await page.getByRole('button', { name: 'Restore default' }).click();
  await page.getByRole('dialog', { name: 'Restore the default dashboard?' }).getByRole('button', { name: 'Restore default' }).click();
  await expect(page.getByText('The dashboard is back to its default.')).toBeVisible();
  await expect(grid.getByTestId('widget-kpi-occupancy')).toBeVisible();
  expect(await ids()).toEqual(before);
  noErrors();
});

test('the receptionist gets her own default, without money widgets', async ({ browser, baseURL }) => {
  const page = await signedIn(browser, baseURL!, 'reception@noura.demo', '/app/noura-salon');
  const noErrors = failOnPageErrors(page);
  const grid = page.getByTestId('dashboard-grid');
  await expect(grid.locator('[data-type="kpi.bookings_today"]')).toBeVisible();
  await expect(grid.locator('[data-type^="finance."]')).toHaveCount(0);
  await expect(grid.locator('[data-type="chart.sales"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Customize dashboard' }).click();
  await page.getByRole('button', { name: 'Add widget' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a widget to the dashboard' });
  await expect(dialog.locator('[data-testid^="add-finance."]')).toHaveCount(0);
  noErrors();
});
