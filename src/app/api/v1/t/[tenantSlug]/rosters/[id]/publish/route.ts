import { z } from 'zod';
import { route } from '@/server/http/route';
import { requireUuidParam } from '@/server/http/params';
import { publishRoster } from '@/server/domains/roster/service';

export const POST = route({
  auth: 'tenant', capability: 'schedule.manage', input: z.object({ version: z.number().int().positive() }),
  handler: async ({ tenant, actor, params, input }) => ({ data: await publishRoster(tenant, actor, requireUuidParam(params, 'id'), input.version) }),
});
