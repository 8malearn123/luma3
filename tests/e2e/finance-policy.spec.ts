import { expect, test, type Browser } from '@playwright/test';
import { creds, failOnPageErrors } from './helpers';

/**
 * Task M6: «السياسات المالية». The owner opens Finance → Financial policies, sets the
 * example targets (salaries 10%, direct costs 20%, operating 15%, products 30%,
 * profit 40% — of revenue), is warned that they add up to 115%, saves, and sees the
 * target-vs-actual table and the problems list.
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

/**
 * Tasks N2 + N3: split «Direct costs» into sub-items (tools 30% and materials 40% of
 * the category, materials fed automatically from service materials), record a
 * supplies expense against «Tools», and read it in the nested table and the charts
 * (bars, donut, table) on the policy page and in the finance report.
 */
test('split a category into sub-items, assign an expense and chart it', async ({ browser, baseURL }) => {
  const page = await signedIn(browser, baseURL!, 'owner@noura.demo', '/app/noura-salon/finance?tab=policy');
  const noErrors = failOnPageErrors(page);
  const tab = page.getByTestId('policy-tab');
  await tab.getByRole('button', { name: 'Edit policies' }).click();
  const drawer = page.getByRole('dialog', { name: 'Edit policies' });
  const direct = drawer.getByTestId('policy-edit-direct_costs');
  await direct.getByRole('button', { name: 'Add a sub-item' }).click();
  await direct.getByRole('button', { name: 'Add a sub-item' }).click();
  await drawer.getByLabel('Name of sub-item 1 in Direct costs').fill('Tools');
  await drawer.getByLabel('Share of sub-item 1 in Direct costs').fill('30');
  await drawer.getByLabel('Name of sub-item 2 in Direct costs').fill('Materials');
  await drawer.getByLabel('Share of sub-item 2 in Direct costs').fill('40');
  await direct.getByTestId('policy-edit-item-direct_costs').nth(1).getByLabel('Counted automatically from').selectOption('materials');
  await expect(direct.getByTestId('policy-edit-sum-direct_costs')).toContainText('70%');
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Financial policies saved.')).toBeVisible();

  const table = tab.getByTestId('policy-table');
  await expect(table.getByTestId('policy-item-direct_costs')).toHaveCount(2);
  await expect(table.getByTestId('policy-item-direct_costs').first()).toContainText('Tools');
  await expect(table.getByTestId('policy-item-direct_costs').first()).toContainText('30%');

  // N3: the charts switch between bars, donut and table.
  const main = tab.getByTestId('policy-chart-main');
  await expect(main).toHaveAttribute('data-kind', 'bar');
  await main.getByTestId('chart-kind-donut').click();
  await expect(main).toHaveAttribute('data-kind', 'donut');
  await expect(main.getByTestId('chart-legend-salaries')).toBeVisible();
  await main.getByTestId('chart-kind-table').click();
  await expect(main.getByRole('table')).toContainText('Salaries');
  await expect(tab.getByTestId('policy-chart-items')).toContainText('Sub-items of Direct costs');

  // An expense recorded against the «Tools» sub-item.
  await page.getByRole('tab', { name: 'Expenses' }).click();
  await page.getByRole('button', { name: 'Add expense' }).click();
  const add = page.getByRole('dialog', { name: 'Add expense' });
  await add.getByLabel('Sub-item').selectOption({ label: 'Tools' });
  await add.getByLabel('Amount').fill('120');
  await add.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('dialog', { name: 'Confirm expense' }).getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('cell', { name: /Tools/ }).first()).toBeVisible();

  await page.getByRole('tab', { name: 'Financial policies' }).click();
  await tab.getByTestId('policy-chart-items').getByTestId('chart-kind-bar').click();
  await expect(tab.getByTestId('policy-chart-items').locator('[data-testid^="chart-bar-"]').first()).toContainText('Tools');

  // The finance report carries the same categories as a chart.
  await page.getByRole('tab', { name: 'Report' }).click();
  await expect(page.getByTestId('report-chart-expenses')).toBeVisible();
  noErrors();
});
