import { expect, test, type Browser } from '@playwright/test';
import { creds, failOnPageErrors } from './helpers';

/**
 * Task M3: «إدارة الأخصائيات» and «إدارة الموظفين» are separate.
 *  1. the owner opens Team → Employees management: the seeded reception / cleaning / IT
 *     employees are a table with department, phone and employment type, filterable by department;
 *  2. she adds a maintenance employee with full job details; it lands in the employees table and
 *     NOT in Specialists management, and the drawer has no services section;
 *  3. the storefront booking page never offers an employee.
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

test('employees are managed apart from specialists, with full job details', async ({ browser, baseURL }) => {
  const page = await signedIn(browser, baseURL!, 'owner@noura.demo', '/app/noura-salon/team');
  const noErrors = failOnPageErrors(page);

  // Specialists management: the beauty specialists only.
  await expect(page.getByRole('tab', { name: 'Specialists management' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Sara/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Reem/ })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Employees management' }).click();
  const table = page.getByTestId('employees-tab');
  await expect(table.getByRole('table')).toBeVisible();
  for (const name of ['Reem', 'Latifa', 'Munira']) await expect(table.getByRole('cell', { name, exact: true })).toBeVisible();
  await expect(table.getByRole('cell', { name: 'Reception', exact: true })).toBeVisible();
  await expect(table.getByText('+966500000101')).toBeVisible();

  // Department filter.
  await table.getByRole('button', { name: /^Cleaning · 1$/ }).click();
  await expect(table.getByRole('cell', { name: 'Latifa', exact: true })).toBeVisible();
  await expect(table.getByRole('cell', { name: 'Reem', exact: true })).toHaveCount(0);
  await table.getByRole('button', { name: /^All departments/ }).click();

  // Add a maintenance employee.
  await page.getByRole('button', { name: 'Add employee' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByLabel('Type', { exact: true })).toHaveValue('employee');
  await expect(drawer.getByText('Services she performs')).toHaveCount(0);
  await drawer.getByRole('textbox').first().fill('حصة');
  await drawer.getByLabel(/^Department/).selectOption('maintenance');
  await drawer.getByLabel('Employment type').selectOption('contract');
  await drawer.getByLabel('Work phone').fill('+966500000199');
  await drawer.getByLabel('Work email').fill('hessa@example.test');
  await drawer.getByLabel('Hire date').fill('2026-03-01');
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(drawer).toBeHidden();

  await expect(table.getByRole('cell', { name: 'حصة', exact: true })).toBeVisible();
  await expect(table.getByRole('cell', { name: 'Maintenance', exact: true })).toBeVisible();
  await expect(table.getByText('+966500000199')).toBeVisible();

  // Opening the row shows the saved job details.
  await table.getByRole('cell', { name: 'حصة', exact: true }).click();
  await expect(drawer.getByLabel('Work email')).toHaveValue('hessa@example.test');
  await expect(drawer.getByLabel(/^Department/)).toHaveValue('maintenance');
  await drawer.getByRole('button', { name: 'Cancel' }).click();

  // Not among the specialists.
  await page.getByRole('tab', { name: 'Specialists management' }).click();
  await expect(page.getByRole('button', { name: /Sara/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /حصة/ })).toHaveCount(0);
  noErrors();
});

test('the storefront never offers an employee', async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ locale: 'en-US' });
  await ctx.addCookies([{ name: 'luma_locale', value: 'en', url: baseURL! }]);
  const page = await ctx.newPage();
  await page.goto('/s/noura-salon/booking');
  await page.getByRole('button', { name: /Cut & style/ }).first().click();
  const staffSelect = page.getByLabel('Choose a specialist');
  await expect(staffSelect).toBeVisible();
  const options = (await staffSelect.locator('option').allTextContents()).join(' | ');
  expect(options).toMatch(/Sara/);
  for (const name of ['Reem', 'Latifa', 'Munira']) expect(options).not.toContain(name);

  // The public team page lists specialists only.
  await page.goto('/s/noura-salon/team');
  await expect(page.getByText('Sara').first()).toBeVisible();
  for (const name of ['Reem', 'Latifa', 'Munira']) await expect(page.getByText(name, { exact: true })).toHaveCount(0);
  await ctx.close();
});
