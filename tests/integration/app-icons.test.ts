import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { withTenant } from '@/server/db/client';
import { storage } from '@/server/infra/storage';
import { iconBackground, storefrontLogoDataUri } from '@/server/domains/storefront/app-icon';
import { LUMA_APP_ICONS as rootMetadata } from '@/shared/app-icons';
import { makeSalon } from '../helpers/salon';

/**
 * Task N1: LUMA's icon in browser tabs and on the iPhone home screen; a storefront
 * uses the business's own logo (opaque tile for iOS), with LUMA's icon as fallback.
 */
const store = vi.hoisted(() => ({ current: null as null | { tenant: { name: string }; brand: { logo_asset_id: string | null; colors: Record<string, string> } } }));
vi.mock('@/app/s/[slug]/_data', () => ({ loadStorefront: async () => store.current }));
const { GET: appIcon } = await import('@/app/s/[slug]/app-icon/[size]/route');
const { GET: manifest } = await import('@/app/s/[slug]/manifest.webmanifest/route');

async function putAsset(tenantId: string, data: Buffer, mime: string, visibility: 'public' | 'private' = 'public') {
  const id = randomUUID();
  const key = `tenants/${tenantId}/${id}`;
  await storage().put(key, data, mime);
  await withTenant(tenantId, (trx) => trx.insertInto('assets').values({
    id, tenant_id: tenantId, kind: 'image', purpose: 'logo', storage_key: key, mime, bytes: data.length, width: 64, height: 64, status: 'ready', visibility, alt_ar: 'شعار', alt_en: 'Logo',
  }).execute());
  return id;
}

const call = <P,>(fn: (r: Request, c: { params: Promise<P> }) => Promise<Response>, path: string, params: P) =>
  fn(new Request(`http://localhost:3000${path}`), { params: Promise.resolve(params) });

describe('app icons (task N1)', () => {
  it('ships LUMA icons for browser tabs, the iPhone home screen and the web manifest', () => {
    const icons = rootMetadata.icons;
    expect(icons.apple).toEqual([expect.objectContaining({ url: '/brand/icons/apple-touch-icon.png', sizes: '180x180' })]);
    expect(icons.icon.map((i) => i.url)).toContain('/brand/icons/favicon-32.png');
    expect(rootMetadata.manifest).toBe('/manifest.webmanifest');
    expect(rootMetadata.appleWebApp).toMatchObject({ capable: true, title: 'LUMA' });
    const m = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
    expect(m).toMatchObject({ short_name: 'LUMA', display: 'standalone', theme_color: '#5B3764' });
    for (const i of [...m.icons.map((x: { src: string }) => x.src), ...icons.icon.map((x) => x.url), icons.apple[0]!.url]) {
      expect(readFileSync(`public${i}`).subarray(1, 4).toString()).toBe('PNG');
    }
  });

  it('PNG sizes are exact and the iPhone icon is opaque', async () => {
    for (const [f, s] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512], ['icon-maskable-512.png', 512], ['favicon-32.png', 32]] as const) {
      const meta = await sharp(`public/brand/icons/${f}`).metadata();
      expect([meta.width, meta.height], f).toEqual([s, s]);
    }
    const stats = await sharp('public/brand/icons/apple-touch-icon.png').stats();
    expect(stats.isOpaque).toBe(true);
    // favicon.ico is a real ICO container (legacy /favicon.ico requests).
    expect([...readFileSync('public/favicon.ico').subarray(0, 4)]).toEqual([0, 0, 1, 0]);
  });

  it('a storefront serves the business logo as its home-screen icon, and LUMA\'s icon without one', async () => {
    const s = await makeSalon();
    const red = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 220, g: 20, b: 60, alpha: 1 } } }).png().toBuffer();
    const logo = await putAsset(s.tenantId, red, 'image/png');
    const priv = await putAsset(s.tenantId, red, 'image/png', 'private');
    const webp = await putAsset(s.tenantId, await sharp(red).webp().toBuffer(), 'image/webp');

    expect(await storefrontLogoDataUri(logo)).toMatch(/^data:image\/png;base64,/);
    expect(await storefrontLogoDataUri(priv)).toBeNull(); // never embeds a private file
    expect(await storefrontLogoDataUri(webp)).toBeNull(); // not embeddable → LUMA icon
    expect(await storefrontLogoDataUri(null)).toBeNull();
    expect(iconBackground({ surface: '#F5EFE6' })).toBe('#F5EFE6');
    expect(iconBackground({ surface: 'url(javascript:x)' })).toBe('#FFFFFF');

    store.current = { tenant: { name: 'Salon Test' }, brand: { logo_asset_id: logo, colors: { surface: '#FFFFFF', primary: '#123456' } } };
    const r = await call(appIcon, `/s/${s.slug}/app-icon/180`, { slug: s.slug, size: '180' });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('image/png');
    const png = Buffer.from(await r.arrayBuffer());
    const meta = await sharp(png).metadata();
    expect([meta.width, meta.height]).toEqual([180, 180]);
    const { data } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    const ch = meta.channels!;
    const px = (x: number, y: number) => [...data.subarray((y * 180 + x) * ch, (y * 180 + x) * ch + 3)];
    expect(px(90, 90)).toEqual([220, 20, 60]); // the logo in the middle
    expect(px(2, 2)).toEqual([255, 255, 255]); // on the store's opaque tile

    expect((await call(appIcon, `/s/${s.slug}/app-icon/999`, { slug: s.slug, size: '999' })).status).toBe(404);

    const mf = await call(manifest, `/s/${s.slug}/manifest.webmanifest`, { slug: s.slug });
    expect(mf.headers.get('content-type')).toContain('application/manifest+json');
    expect(await mf.json()).toMatchObject({
      name: 'Salon Test', start_url: `/s/${s.slug}`, theme_color: '#123456',
      icons: [expect.objectContaining({ src: `/s/${s.slug}/app-icon/192` }), expect.objectContaining({ src: `/s/${s.slug}/app-icon/512` })],
    });

    // No logo → LUMA's icon.
    store.current = { tenant: { name: 'Salon Test' }, brand: { logo_asset_id: null, colors: {} } };
    const fb = await call(appIcon, `/s/${s.slug}/app-icon/180`, { slug: s.slug, size: '180' });
    expect(fb.status).toBe(302);
    expect(fb.headers.get('location')).toMatch(/\/brand\/icons\/apple-touch-icon\.png$/);
    store.current = null;
    expect((await call(manifest, '/s/missing/manifest.webmanifest', { slug: 'missing' })).status).toBe(404);
  });
});
