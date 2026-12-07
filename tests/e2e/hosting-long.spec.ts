import { expect, test, type Browser } from '@playwright/test';
import { DateTime } from 'luxon';
import { creds, failOnPageErrors } from './helpers';

/**
 * Task M2: a freelancer books a salon space for a whole day / week / month.
 *  1. the salon («الروشة») changes the week price of its seeded space K-1 in the listing form;
 *  2. the expert (lamar-makeup) searches "Whole week", sees the week price and that the whole
 *     period is free, books it, pays in the sandbox, and finds it under her upcoming bookings.
 * The week starts 70 days ahead, past any seeded appointment of the specialist linked to K-1.
 */
test.use({ viewport: { width: 1280, height: 900 } });
test.describe.configure({ mode: 'serial' });

const START = DateTime.now().setZone('Asia/Riyadh').plus({ days: 70 }).toISODate()!;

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

test('the salon sets a week price on its space in the listing form', async ({ browser, baseURL }) => {
  const host = await signedIn(browser, baseURL!, 'owner@noura.demo', '/app/noura-salon/hosting');
  const done = failOnPageErrors(host);
  await host.getByRole('tab', { name: 'Spaces' }).click();
  const card = host.getByTestId('listing-K-1');
  await expect(card).toContainText('Week price');
  await card.getByRole('button', { name: 'Edit space' }).click();
  const drawer = host.getByRole('dialog');
  const group = drawer.getByRole('group', { name: 'Long booking prices (optional)' });
  await expect(group.getByLabel('Whole day price')).toHaveValue('350');
  await group.getByLabel('Week price (7 days)').fill('1700');
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(drawer).toBeHidden();
  await expect(card).toContainText(/Week price: .*1,700/);
  done();
  await host.context().close();
});

test('the expert books the space for a whole week and pays', async ({ browser, baseURL }) => {
  const expert = await signedIn(browser, baseURL!, 'lamar@lamar.demo', '/app/lamar-makeup/workspace');
  const done = failOnPageErrors(expert);
  await expert.getByLabel('Booking type').selectOption({ label: 'Whole week' });
  await expect(expert.getByLabel('Start time')).toHaveCount(0); // hours apply to hourly bookings only
  await expert.getByLabel(/^Start date/).fill(START);
  await expert.getByRole('button', { name: 'Search' }).click();
  const card = expert.getByRole('button', { name: /K-1|Beauty chair/ }).first();
  await expect(card).toContainText('Week price');
  await expect(card).toContainText(/1,700/);
  await card.click();

  const drawer = expert.getByRole('dialog');
  const check = drawer.getByTestId('period-check');
  await expect(check).toContainText('The whole period is available');
  await expect(check).toContainText(/working days/);
  await drawer.getByRole('button', { name: 'Total with add-ons' }).click();
  await expect(drawer.getByTestId('price-breakdown')).toContainText(/1,700/);
  await drawer.getByRole('button', { name: 'Book', exact: true }).click();

  await expect(expert).toHaveURL(/booking=/);
  const bd = expert.getByRole('dialog');
  await bd.getByRole('button', { name: 'Pay now' }).click();
  await expert.waitForURL(/\/sandbox\/checkout\//);
  await expert.getByRole('button', { name: 'Simulate successful payment' }).click();
  await expert.waitForURL(/\/app\/lamar-makeup\/workspace\?booking=/);
  await expect(expert.getByRole('dialog').getByText('Confirmed', { exact: true })).toBeVisible({ timeout: 30_000 });

  // Her upcoming bookings show it as one week-long booking.
  await expert.goto('/app/lamar-makeup/workspace');
  await expert.getByRole('tab', { name: 'Upcoming' }).click();
  await expect(expert.getByText(/Whole week ·/).first()).toBeVisible();
  done();
  await expert.context().close();
});
