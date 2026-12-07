import { expect, test, type Browser } from '@playwright/test';
import { DateTime } from 'luxon';
import { creds, failOnPageErrors } from './helpers';

/**
 * Task M4: the interactive daily work grid.
 *  1. the owner opens Team → Daily work grid for a future day: there is no grid yet;
 *  2. she creates an EMPTY grid split by HOURS (2-hour slots) → columns 10:00–12:00 …;
 *  3. she DRAGS Sara (specialist) and Reem (reception employee) into the grid, DRAGS the
 *     task «Reception» onto Reem's 10:00 cell and «Serving clients» onto Sara's 12:00 cell,
 *     then MOVES Sara's task to 14:00 by dragging the chip; a reload shows the same grid;
 *  4. keyboard alternative: clicking a cell opens a task menu;
 *  5. she switches the day to SHIFTS (confirming the reset) and publishes it.
 */
test.use({ viewport: { width: 1440, height: 950 } });
test.describe.configure({ mode: 'serial' });

let day = DateTime.now().setZone('Asia/Riyadh').plus({ days: 40 });
while (day.weekday === 5) day = day.plus({ days: 1 }); // the salon is closed on Fridays
const DATE = day.toISODate()!;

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

test('owner builds a day by dragging people and tasks into an empty hourly grid', async ({ browser, baseURL }) => {
  const page = await signedIn(browser, baseURL!, 'owner@noura.demo', '/app/noura-salon/team');
  const noErrors = failOnPageErrors(page);
  await page.goto(`/app/noura-salon/team?tab=roster&rdate=${DATE}`);
  const tab = page.getByTestId('roster-tab');
  await expect(tab.getByText('No grid for this day yet')).toBeVisible();

  await tab.getByLabel('Hours').check();
  await tab.getByLabel('Opens').fill('10:00');
  await tab.getByLabel('Closes').fill('18:00');
  await tab.getByLabel('Slot length').selectOption('120');
  await tab.getByRole('button', { name: 'Create the empty grid' }).click();

  const grid = page.getByTestId('roster-grid');
  await expect(grid.getByRole('columnheader', { name: '10:00–12:00' })).toBeVisible();
  await expect(grid.getByRole('columnheader', { name: '16:00–18:00' })).toBeVisible();
  await expect(tab.getByText('The grid is empty — drag the first person into it.')).toBeVisible();

  // Drag people into the grid.
  await page.getByTestId('pool-person-Sara').dragTo(grid.getByText('The grid is empty — drag the first person into it.'));
  await expect(page.getByTestId('roster-row-Sara')).toBeVisible();
  await page.getByTestId('pool-person-Reem').dragTo(grid.getByText('Drop a person here to add them'));
  await expect(page.getByTestId('roster-row-Reem')).toBeVisible();

  // Drag tasks onto cells.
  await page.getByTestId('pool-task-Reception').dragTo(page.getByTestId('cell-Reem-10:00'));
  await expect(page.getByTestId('cell-Reem-10:00')).toContainText('Reception');
  await page.getByTestId('pool-task-Serving clients').dragTo(page.getByTestId('cell-Sara-12:00'));
  await expect(page.getByTestId('cell-Sara-12:00')).toContainText('Serving clients');
  // Move Sara's task chip to 14:00.
  await page.getByTestId('cell-Sara-12:00').getByText('Serving clients').dragTo(page.getByTestId('cell-Sara-14:00'));
  await expect(page.getByTestId('cell-Sara-14:00')).toContainText('Serving clients');
  await expect(page.getByTestId('cell-Sara-12:00')).not.toContainText('Serving clients');
  await expect(tab.getByText('Saved')).toBeVisible();

  // Keyboard / click alternative.
  await page.getByTestId('cell-Reem-12:00').click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('button', { name: 'Cleaning & sterilising' }).click();
  await expect(page.getByTestId('cell-Reem-12:00')).toContainText('Cleaning & sterilising');
  await expect(tab.getByText('Saved')).toBeVisible();

  // Persisted.
  await page.reload();
  await expect(page.getByTestId('cell-Reem-10:00')).toContainText('Reception');
  await expect(page.getByTestId('cell-Sara-14:00')).toContainText('Serving clients');
  await expect(page.getByTestId('cell-Reem-12:00')).toContainText('Cleaning & sterilising');
  noErrors();
});

test('owner switches the day to shifts and publishes it', async ({ browser, baseURL }) => {
  const page = await signedIn(browser, baseURL!, 'owner@noura.demo', '/app/noura-salon/team');
  const noErrors = failOnPageErrors(page);
  await page.goto(`/app/noura-salon/team?tab=roster&rdate=${DATE}`);
  const tab = page.getByTestId('roster-tab');
  await tab.getByRole('button', { name: 'Day settings' }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByLabel('Shifts').check();
  await drawer.getByRole('button', { name: 'Morning & evening' }).click();
  await drawer.getByRole('button', { name: 'Save settings' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Change and clear cells' }).click();

  const grid = page.getByTestId('roster-grid');
  await expect(grid.getByRole('columnheader', { name: /Morning/ })).toBeVisible();
  await expect(grid.getByRole('columnheader', { name: /Evening/ })).toBeVisible();
  await expect(page.getByTestId('roster-row-Sara')).toBeVisible(); // people stay

  await page.getByTestId('pool-task-Reception').dragTo(page.getByTestId('roster-row-Reem').getByRole('cell').first());
  await expect(page.getByTestId('roster-row-Reem').getByRole('cell').first()).toContainText('Reception');
  await page.getByTestId('pool-task-Serving clients').dragTo(page.getByTestId('roster-row-Sara').getByRole('cell').first());
  await expect(page.getByTestId('roster-row-Sara').getByRole('cell').first()).toContainText('Serving clients');
  await tab.getByRole('button', { name: 'Publish and notify the team' }).click();
  await expect(tab.getByText('Published', { exact: true })).toBeVisible();
  noErrors();

  // Sara (specialist login) sees her published task in her portal, from the notification link.
  const sara = await signedIn(browser, baseURL!, 'sara@noura.demo', '/app/noura-salon/me');
  await sara.goto(`/app/noura-salon/me?roster=${DATE}`);
  await expect(sara.getByTestId('my-roster')).toContainText('Serving clients');
  await expect(sara.getByTestId('my-roster')).toContainText('Morning');
});
