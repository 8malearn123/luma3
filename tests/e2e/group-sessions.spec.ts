import { expect, test } from '@playwright/test';
import { failOnPageErrors, signIn } from './helpers';

/**
 * LUMA-AUDIT-032: a group-session seat is reached from the storefront
 * navigation and paid like any booking (here online, in the sandbox). The
 * seeded «الروشة» workshop has one upcoming session.
 */
test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: 'luma_locale', value: 'en', url: baseURL! }]);
});

test('customer finds group sessions in the storefront navigation, books a seat and pays online; the owner sees the seat', async ({ page, browser, baseURL }) => {
  const done = failOnPageErrors(page);
  await signIn(page, 'customer@demo.test', '/s/noura-salon');
  await page.waitForURL(/\/s\/noura-salon$/);
  await page.getByRole('navigation', { name: 'Main navigation' }).first().getByRole('link', { name: 'Group sessions' }).click();
  await page.waitForURL(/\/s\/noura-salon\/groups$/);
  const workshop = page.getByRole('listitem').filter({ hasText: 'Everyday makeup workshop' }).first();
  await expect(workshop).toBeVisible();
  await expect(workshop.getByText('8 left')).toBeVisible();
  await workshop.getByRole('button', { name: 'Book a seat' }).click();

  // The seat is held like any booking; the customer chooses from the real payment options.
  await page.waitForURL(/\/checkout\/booking\//);
  await expect(page.getByRole('heading', { name: 'Complete your booking' })).toBeVisible();
  await expect(page.getByText(/This time is held for you/)).toBeVisible();
  await page.getByLabel('Pay the full amount now').check();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await page.waitForURL(/\/sandbox\/checkout\//);
  await page.getByRole('button', { name: 'Simulate successful payment' }).click();
  await page.waitForURL(/\/checkout\/booking\/.*payment=/);
  await expect(page.getByRole('heading', { name: /Your booking is confirmed/ })).toBeVisible({ timeout: 45_000 });
  done();

  // The seat counts against capacity on the storefront…
  await page.goto('/s/noura-salon/groups');
  await expect(page.getByRole('listitem').filter({ hasText: 'Everyday makeup workshop' }).first().getByText('7 left')).toBeVisible();

  // …and in the owner's dashboard.
  const ctx = await browser.newContext();
  await ctx.addCookies([{ name: 'luma_locale', value: 'en', url: baseURL! }]);
  const owner = await ctx.newPage();
  await signIn(owner, 'owner@noura.demo', '/app/noura-salon/groups');
  await owner.waitForURL(/\/app\/noura-salon\/groups/);
  await expect(owner.getByText('Everyday makeup workshop').first()).toBeVisible();
  await expect(owner.getByText(/1\s*\/\s*8/).first()).toBeVisible();
  await ctx.close();
});
