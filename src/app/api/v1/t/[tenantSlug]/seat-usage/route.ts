import { route } from '@/server/http/route';
import { addSeatUsage, seatDay } from '@/server/domains/commerce/seat-usage';
import { seatDayQuery, seatUsageInput } from '@/shared/schemas/seat-usage';

/** Task M5: the seats of one branch for one day, with devices and products used at each. */
export const GET = route({
  auth: 'tenant', capability: ['inventory.view', 'inventory.manage'], feature: 'feature.inventory', input: seatDayQuery,
  handler: async ({ tenant, input }) => ({ data: await seatDay(tenant, input) }),
});

/** Assign devices and/or issue products to a seat for a time window (one key per user operation). */
export const POST = route({
  auth: 'tenant', capability: 'inventory.manage', feature: 'feature.inventory', input: seatUsageInput, idempotency: 'required',
  handler: async ({ tenant, actor, input, idempotencyKey }) => ({ status: 201, data: await addSeatUsage(tenant, actor, input, idempotencyKey!) }),
});
