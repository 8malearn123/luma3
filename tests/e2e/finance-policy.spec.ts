import { expect, test, type Browser } from '@playwright/test';
import { creds, failOnPageErrors } from './helpers';

/**
 * Task M6: «السياسات المالية». The owner opens Finance → Financial policies, sets the
 * example targets (salaries 10%, direct costs 20%, operating 15%, products 30%,
 * profit 40% — of revenue), is warned that they add up to 115%, saves, and sees the
 * target-vs-actual table and the problems list.
 */
test.use({ viewport: { width: 1280, height: 900 } });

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

test('set spending targets as a share of revenue and see the problems', async ({ browser, baseURL }) => {
  const page = await signedIn(browser, baseURL!, 'owner@noura.demo', '/app/noura-salon/finance?tab=policy');
  const noErrors = failOnPageErrors(page);
  await expect(page.getByRole('tab', { name: 'Financial policies' })).toHaveAttribute('aria-selected', 'true');
  const tab = page.getByTestId('policy-tab');
  await expect(tab.getByText('No financial policies set yet')).toBeVisible();

  await tab.getByRole('button', { name: 'Edit policies' }).click();
  const drawer = page.getByRole('dialog', { name: 'Edit policies' });
  for (const [label, v] of [['Salaries (%)', '10'], ['Direct costs (%)', '20'], ['Operating expenses (%)', '15'], ['Product costs (%)', '30'], ['Profit (%)', '40']] as const) {
    await drawer.getByLabel(label).fill(v);
  }
  await expect(drawer.getByText(/The shares add up to 115%/)).toBeVisible();
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Financial policies saved.')).toBeVisible();

  await expect(tab.getByText('No financial policies set yet')).toHaveCount(0);
  await expect(tab.getByTestId('policy-problems')).toContainText('The shares add up to 115%, over 100%');
  const table = tab.getByTestId('policy-table');
  await expect(table.getByTestId('policy-row-salaries')).toContainText('10%');
  await expect(table.getByTestId('policy-row-profit')).toContainText('40%');
  for (const c of ['salaries', 'direct_costs', 'operating', 'products', 'profit']) {
    await expect(table.getByTestId(`policy-row-${c}`).locator('td').last()).not.toBeEmpty();
  }
  noErrors();
});
