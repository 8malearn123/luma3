import { z } from 'zod';
import { route } from '@/server/http/route';
import { requireUuidParam } from '@/server/http/params';
import { setExpensePolicyItem } from '@/server/domains/finance/service';

/** Task N2: assign an expense to a financial-policy sub-item (or clear it with null). */
export const PUT = route({
  auth: 'tenant', capability: 'finance.manage', input: z.object({ policy_item_id: z.string().uuid().nullable() }),
  handler: async ({ tenant, actor, params, input }) => ({ data: await setExpensePolicyItem(tenant, actor, requireUuidParam(params, 'id'), input.policy_item_id) }),
});
