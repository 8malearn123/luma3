import { route } from '@/server/http/route';
import { requireUuidParam } from '@/server/http/params';
import { setResourceTypeRole } from '@/server/domains/commerce/seat-usage';
import { resourceTypeRole } from '@/shared/schemas/seat-usage';

/** Marks a resource type as seats, devices or other (drives the seat consumables page). */
export const PATCH = route({
  auth: 'tenant', capability: 'catalog.edit', feature: 'feature.resources', input: resourceTypeRole,
  handler: async ({ tenant, actor, params, input }) => ({ data: await setResourceTypeRole(tenant, actor, requireUuidParam(params, 'id'), input.role) }),
});
