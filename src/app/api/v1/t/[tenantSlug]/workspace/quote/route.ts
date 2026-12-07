import { z } from 'zod';
import { route } from '@/server/http/route';
import { quoteSpace } from '@/server/domains/hosting/search';
import { LONG_PERIODS } from '@/shared/schemas/hosting';

/** Base chair price vs total with add-ons, before paying. */
export const POST = route({
  auth: 'tenant', capability: 'workspace.book', feature: 'workspace.book',
  input: z.object({
    listing_id: z.string().uuid(),
    duration_min: z.number().int().min(15).max(1440).optional(),
    /** Task M2: a whole day / week / month starting on start_date. */
    period: z.enum(LONG_PERIODS).optional(),
    start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    addons: z.array(z.object({ addon_id: z.string().uuid(), quantity: z.number().int().min(1).max(50) }).strict()).max(20).default([]),
  }).strict().refine((v) => (v.period ? !!v.start_date && v.duration_min == null : v.duration_min != null), 'Send duration_min, or period with start_date'),
  handler: async ({ tenant, input }) => ({ data: await quoteSpace(tenant, input) }),
});
