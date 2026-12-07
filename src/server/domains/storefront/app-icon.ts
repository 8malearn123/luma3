import { sql } from 'kysely';
import { db } from '../../db/client';
import { storage } from '../../infra/storage';

/** Raster/vector types the icon renderer can embed (no WebP/AVIF/GIF). */
const EMBEDDABLE = new Set(['image/png', 'image/jpeg', 'image/svg+xml']);
const MAX_BYTES = 2_000_000;

/**
 * The business's PUBLIC, ready logo as a data URI for the home-screen icon, or null
 * when it has none or the file cannot be embedded (then LUMA's icon is used).
 */
export async function storefrontLogoDataUri(assetId: string | null | undefined): Promise<string | null> {
  if (!assetId) return null;
  const r = await sql<{ storage_key: string; mime: string; visibility: string; status: string }>`
    select * from app.asset_for_serving(${assetId})`.execute(db());
  const a = r.rows[0];
  if (!a || a.status !== 'ready' || a.visibility !== 'public' || !EMBEDDABLE.has(a.mime)) return null;
  const data = await storage().get(a.storage_key);
  if (!data || data.length > MAX_BYTES) return null;
  return `data:${a.mime};base64,${Buffer.from(data).toString('base64')}`;
}

/** Icon sizes a storefront serves: iPhone home screen (180) and the web manifest (192, 512). */
export const STOREFRONT_ICON_SIZES = [180, 192, 512] as const;

/** A readable background for the logo tile: the store's surface colour when it is a hex colour, else white. */
export function iconBackground(colors: unknown): string {
  const c = (colors ?? {}) as Record<string, unknown>;
  for (const k of ['surface', 'background']) {
    const v = c[k];
    if (typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v)) return v;
  }
  return '#FFFFFF';
}
