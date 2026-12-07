import { route } from '@/server/http/route';
import { requireUuidParam } from '@/server/http/params';
import { updateRosterTask } from '@/server/domains/roster/service';
import { rosterTaskPatch } from '@/shared/schemas/roster';

export const PATCH = route({
  auth: 'tenant', capability: 'schedule.manage', input: rosterTaskPatch,
  handler: async ({ tenant, actor, params, input }) => ({ data: await updateRosterTask(tenant, actor, requireUuidParam(params, 'id'), input) }),
});
