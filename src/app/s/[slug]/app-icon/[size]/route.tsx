import { ImageResponse } from 'next/og';
import { loadStorefront } from '../../_data';
import { iconBackground, storefrontLogoDataUri, STOREFRONT_ICON_SIZES } from '@/server/domains/storefront/app-icon';

/**
 * GET /s/:slug/app-icon/:size — the store's home-screen icon (iPhone 180, manifest 192/512):
 * the business's logo centred on an opaque tile (iOS turns transparency black). Without a
 * usable logo it falls back to LUMA's icon.
 */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string; size: string }> }) {
  const { slug, size: raw } = await params;
  const size = Number(raw);
  if (!(STOREFRONT_ICON_SIZES as readonly number[]).includes(size)) return new Response('Not found', { status: 404 });
  const fallback = new URL(size === 180 ? '/brand/icons/apple-touch-icon.png' : `/brand/icons/icon-${size === 192 ? 192 : 512}.png`, req.url);
  const data = await loadStorefront(slug).catch(() => null);
  const logo = data ? await storefrontLogoDataUri(data.brand.logo_asset_id).catch(() => null) : null;
  if (!data || !logo) return Response.redirect(fallback, 302);
  const box = Math.round(size * 0.74);
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: iconBackground(data.brand.colors) }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logo} alt="" width={box} height={box} style={{ objectFit: 'contain' }} />
      </div>
    ),
    { width: size, height: size, headers: { 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400' } },
  );
}
