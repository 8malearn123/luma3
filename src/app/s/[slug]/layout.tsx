import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getLocale } from '@/i18n/server';
import { StorefrontShell } from '@/ui/storefront/StorefrontShell';
import { fontHref } from '@/ui/storefront/theme';
import { pk } from '@/ui/storefront/context';
import { loadStorefront } from './_data';
import { storefrontBadge } from '@/server/domains/marketplace';
import { MarketAttribution } from '@/ui/storefront/MarketAttribution';
import { VerifiedStrip } from '@/ui/storefront/VerifiedStrip';
import { storefrontSellingBySlug } from '@/server/domains/storefront-public';
import { translate } from '@/i18n';

type Props = { children: React.ReactNode; params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const data = await loadStorefront(slug);
  if (!data) return { title: 'Not found', robots: { index: false } };
  const locale = await getLocale();
  const tagline = locale === 'ar' ? data.brand.tagline_ar || data.brand.tagline_en : data.brand.tagline_en || data.brand.tagline_ar;
  return {
    title: { default: data.tenant.name, template: `%s · ${data.tenant.name}` },
    description: tagline ?? undefined,
    robots: { index: true, follow: true },
    // The store's own icon in the browser tab and on the phone home screen (the business's
    // logo; LUMA's icon when it has none — see app-icon/[size]/route.tsx).
    icons: {
      icon: data.brand.logo_asset_id
        ? [{ url: `/api/v1/media/${data.brand.logo_asset_id}` }]
        : [{ url: '/brand/icons/favicon-32.png', sizes: '32x32', type: 'image/png' }],
      apple: [{ url: `/s/${slug}/app-icon/180`, sizes: '180x180', type: 'image/png' }],
    },
    manifest: `/s/${slug}/manifest.webmanifest`,
    appleWebApp: { capable: true, title: data.tenant.name, statusBarStyle: 'default' },
    openGraph: { title: data.tenant.name, description: tagline ?? undefined, siteName: data.tenant.name },
  };
}

/** Public storefront shell: the business's theme, fonts, navigation, booking entry and footer. */
export default async function StorefrontLayout({ children, params }: Props) {
  const { slug } = await params;
  const data = await loadStorefront(slug);
  if (!data) notFound();
  const locale = await getLocale();
  const path = (await headers()).get('x-pathname') ?? '';
  const seg = path.split('?')[0]!.split('/')[3] ?? '';
  const active = ['services', 'products', 'team', 'about', 'contact'].includes(seg) ? seg : seg === 'pages' ? (data.pages.find((p) => p.slug === path.split('/')[4])?.kind ?? '') : seg === '' ? 'home' : '';
  void pk;
  const badge = await storefrontBadge(slug).catch(() => ({ verified: false }));
  // R4: after the subscription's grace window the store stays visible but takes no new bookings/orders.
  const selling = await storefrontSellingBySlug(slug);
  return (
    <>
      <link rel="stylesheet" href={fontHref(data.brand)} precedence="default" />
      <StorefrontShell ctx={{ data, locale }} activePath={active}>
        <MarketAttribution slug={slug} />
        {badge.verified ? <VerifiedStrip locale={locale} /> : null}
        {!selling ? (
          <p role="status" data-testid="storefront-selling-paused" className="mx-4 mt-4 rounded-sf border border-sf-border bg-sf-surface px-4 py-3 text-center text-sm sm:mx-6">
            {translate(locale, 'storefront.selling_paused')}
          </p>
        ) : null}
        {children}
      </StorefrontShell>
    </>
  );
}
