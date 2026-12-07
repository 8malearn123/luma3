import { z } from 'zod';
import { route } from '@/server/http/route';
import { myRoster } from '@/server/domains/roster/service';

/** The caller's own published tasks for a date (staff portal). */
export const GET = route({
  auth: 'tenant', capability: ['schedule.view_own', 'schedule.manage'], input: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  handler: async ({ tenant, input }) => ({ data: await myRoster(tenant, input.date) }),
});
