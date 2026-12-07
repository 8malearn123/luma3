import { loadStorefront } from '../_data';
import { iconBackground } from '@/server/domains/storefront/app-icon';

/** GET /s/:slug/manifest.webmanifest — "Add to home screen" opens the store with its own name and logo. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await loadStorefront(slug).catch(() => null);
  if (!data) return new Response('Not found', { status: 404 });
  const base = `/s/${encodeURIComponent(slug)}`;
  const colors = (data.brand.colors ?? {}) as Record<string, unknown>;
  const theme = typeof colors.primary === 'string' && /^#[0-9a-f]{3,8}$/i.test(colors.primary) ? colors.primary : '#5B3764';
  const body = {
    name: data.tenant.name,
    short_name: data.tenant.name.slice(0, 12),
    start_url: base,
    scope: `${base}/`,
    display: 'standalone',
    dir: 'auto',
    background_color: iconBackground(data.brand.colors),
    theme_color: theme,
    icons: [
      { src: `${base}/app-icon/192`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `${base}/app-icon/512`, sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  };
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}
