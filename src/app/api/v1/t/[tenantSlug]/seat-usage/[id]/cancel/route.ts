import { route } from '@/server/http/route';
import { requireUuidParam } from '@/server/http/params';
import { cancelSeatUsage } from '@/server/domains/commerce/seat-usage';
import { seatUsageCancel } from '@/shared/schemas/seat-usage';

/** Frees the device, or returns the product to stock at the cost it was issued at. */
export const POST = route({
  auth: 'tenant', capability: 'inventory.manage', feature: 'feature.inventory', input: seatUsageCancel,
  handler: async ({ tenant, actor, params, input }) => ({ data: await cancelSeatUsage(tenant, actor, requireUuidParam(params, 'id'), input.reason) }),
});
