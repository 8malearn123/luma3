import { expect, test } from '@playwright/test';

/**
 * Task N1: LUMA's logo in the browser tab and on the iPhone home screen; a salon's
 * public store carries its own icon links and its own "Add to home screen" manifest.
 */
test('LUMA pages link the tab icon, the iPhone icon and the manifest', async ({ page, request }) => {
  await page.goto('/');
  const head = page.locator('head');
  await expect(head.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', '/brand/icons/apple-touch-icon.png');
  await expect(head.locator('link[rel="icon"][sizes="32x32"]')).toHaveAttribute('href', '/brand/icons/favicon-32.png');
  await expect(head.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
  await expect(head.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute('content', 'LUMA');
  for (const p of ['/brand/icons/apple-touch-icon.png', '/brand/icons/favicon-32.png', '/brand/icons/icon-512.png', '/favicon.ico']) {
    const r = await request.get(p);
    expect(r.status(), p).toBe(200);
  }
  const m = await (await request.get('/manifest.webmanifest')).json();
  expect(m.short_name).toBe('LUMA');
});

test('a salon store has its own home-screen icon and manifest', async ({ page, request }) => {
  await page.goto('/s/noura-salon');
  const head = page.locator('head');
  await expect(head.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', '/s/noura-salon/app-icon/180');
  await expect(head.locator('link[rel="manifest"]')).toHaveAttribute('href', '/s/noura-salon/manifest.webmanifest');
  await expect(head.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  const icon = await request.get('/s/noura-salon/app-icon/180');
  expect(icon.status()).toBe(200);
  expect(icon.headers()['content-type']).toBe('image/png');
  const m = await (await request.get('/s/noura-salon/manifest.webmanifest')).json();
  expect(m).toMatchObject({ name: 'الروشة', start_url: '/s/noura-salon', display: 'standalone' });
});
