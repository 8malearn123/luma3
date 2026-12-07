import type { Metadata } from 'next';

/**
 * LUMA's icon in browser tabs and on phone home screens (iPhone: apple-touch-icon +
 * appleWebApp). Set as metadata (not app/icon.* files) so a storefront's layout can
 * replace them with the business's own logo — file-based icons would win over any
 * segment's metadata. PNGs come from scripts/generate-icons.mjs.
 */
export const LUMA_APP_ICONS = {
  icons: {
    icon: [
      { url: '/brand/icons/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/brand/icons/favicon-16.png', sizes: '16x16', type: 'image/png' },
      { url: '/brand/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: [{ url: '/brand/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'LUMA', statusBarStyle: 'default' },
} satisfies Metadata;
