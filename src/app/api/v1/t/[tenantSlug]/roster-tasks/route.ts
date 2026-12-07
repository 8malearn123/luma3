import { route } from '@/server/http/route';
import { createRosterTask, listRosterTasks } from '@/server/domains/roster/service';
import { rosterTaskInput } from '@/shared/schemas/roster';

export const GET = route({
  auth: 'tenant', capability: 'schedule.manage',
  handler: async ({ tenant }) => ({ data: await listRosterTasks(tenant) }),
});
export const POST = route({
  auth: 'tenant', capability: 'schedule.manage', input: rosterTaskInput,
  handler: async ({ tenant, actor, input }) => ({ status: 201, data: await createRosterTask(tenant, actor, input) }),
});
