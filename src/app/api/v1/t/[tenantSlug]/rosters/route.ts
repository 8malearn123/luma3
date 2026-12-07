import { route } from '@/server/http/route';
import { getRosterDay, setupRoster } from '@/server/domains/roster/service';
import { rosterQuery, rosterSetupInput } from '@/shared/schemas/roster';

/** Task M4: the daily work grid of one branch and date (with leave / hours / bookings as context). */
export const GET = route({
  auth: 'tenant', capability: 'schedule.manage', input: rosterQuery,
  handler: async ({ tenant, input }) => ({ data: await getRosterDay(tenant, input) }),
});
/** Creates the empty grid for the day, or changes its hours and how it is split (shifts / hours). */
export const PUT = route({
  auth: 'tenant', capability: 'schedule.manage', input: rosterSetupInput,
  handler: async ({ tenant, actor, input }) => ({ data: await setupRoster(tenant, actor, input) }),
});
