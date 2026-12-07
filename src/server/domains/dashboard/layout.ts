import { sql } from 'kysely';
import { withTenant } from '@/server/db/client';
import { Errors } from '@/server/http/errors';
import type { TenantAccess } from '@/server/tenancy/access';
import { dashboardLayoutSchema, type DashboardLayout } from '@/shared/schemas/dashboard';

/**
 * Task N4: the signed-in member's own dashboard layout in this business.
 * Null means "use the default layout for my role". A stored layout that no longer
 * parses (an old widget type, say) is treated as absent rather than failing the page.
 */
export async function readDashboardLayout(access: TenantAccess, userId: string): Promise<DashboardLayout | null> {
  const row = await withTenant(access.tenantId, (trx) => trx.selectFrom('dashboard_layouts').select('layout')
    .where('tenant_id', '=', access.tenantId).where('user_id', '=', userId).executeTakeFirst());
  if (!row) return null;
  const parsed = dashboardLayoutSchema.safeParse(row.layout);
  return parsed.success ? parsed.data : null;
}

function ownLayoutOnly(access: TenantAccess) {
  // Platform support sessions look at a business; they do not keep a dashboard in it.
  if (access.role === 'support' || !access.membershipId) throw Errors.forbidden('Only members keep a dashboard layout', { reason: 'not_a_member' });
}

export async function saveDashboardLayout(access: TenantAccess, userId: string, layout: DashboardLayout): Promise<DashboardLayout> {
  ownLayoutOnly(access);
  const json = JSON.stringify(layout);
  await withTenant(access.tenantId, (trx) => trx.insertInto('dashboard_layouts')
    .values({ tenant_id: access.tenantId, user_id: userId, layout: sql`${json}::jsonb` })
    .onConflict((oc) => oc.columns(['tenant_id', 'user_id']).doUpdateSet({ layout: sql`${json}::jsonb`, updated_at: sql`now()` }))
    .execute());
  return layout;
}

export async function resetDashboardLayout(access: TenantAccess, userId: string): Promise<null> {
  ownLayoutOnly(access);
  await withTenant(access.tenantId, (trx) => trx.deleteFrom('dashboard_layouts')
    .where('tenant_id', '=', access.tenantId).where('user_id', '=', userId).execute());
  return null;
}
