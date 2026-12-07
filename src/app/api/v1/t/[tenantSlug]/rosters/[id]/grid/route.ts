import { route } from '@/server/http/route';
import { requireUuidParam } from '@/server/http/params';
import { saveRosterGrid } from '@/server/domains/roster/service';
import { rosterGridInput } from '@/shared/schemas/roster';

export const PUT = route({
  auth: 'tenant', capability: 'schedule.manage', input: rosterGridInput,
  handler: async ({ tenant, actor, params, input }) => ({ data: await saveRosterGrid(tenant, actor, requireUuidParam(params, 'id'), input) }),
});
