import { route } from '@/server/http/route';
import { readDashboardLayout, resetDashboardLayout, saveDashboardLayout } from '@/server/domains/dashboard/layout';
import { dashboardLayoutSchema } from '@/shared/schemas/dashboard';

/**
 * Task N4: the caller's own dashboard layout. Any member may read and change her
 * own (also in a read-only workspace — it is a personal view setting, not business data).
 */
export const GET = route({
  auth: 'tenant',
  handler: async ({ tenant, user }) => ({ data: { layout: await readDashboardLayout(tenant, user.userId) } }),
});

export const PUT = route({
  auth: 'tenant', allowReadOnly: true, input: dashboardLayoutSchema,
  handler: async ({ tenant, user, input }) => ({ data: { layout: await saveDashboardLayout(tenant, user.userId, input) } }),
});

export const DELETE = route({
  auth: 'tenant', allowReadOnly: true,
  handler: async ({ tenant, user }) => ({ data: { layout: await resetDashboardLayout(tenant, user.userId) } }),
});
