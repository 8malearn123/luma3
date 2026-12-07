import { route } from '@/server/http/route';
import { financePolicyReview } from '@/server/domains/finance/policy';
import { financePolicyReviewQuery } from '@/shared/schemas/finance-policy';

/** Targets vs actuals for a period, with the problems found. */
export const GET = route({
  auth: 'tenant', capability: 'finance.view', feature: 'feature.finance_reports', input: financePolicyReviewQuery,
  handler: async ({ tenant, input }) => ({ data: await financePolicyReview(tenant, input.from, input.to) }),
});
