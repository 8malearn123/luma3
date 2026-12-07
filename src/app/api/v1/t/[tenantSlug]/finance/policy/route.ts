import { route } from '@/server/http/route';
import { getFinancePolicy, setFinancePolicy } from '@/server/domains/finance/policy';
import { financePolicyInput } from '@/shared/schemas/finance-policy';

/** Task M6: the owner's spending targets as a share of revenue. */
export const GET = route({
  auth: 'tenant', capability: 'finance.view', feature: 'feature.finance_reports',
  handler: async ({ tenant }) => ({ data: await getFinancePolicy(tenant) }),
});

export const PUT = route({
  auth: 'tenant', capability: 'finance.manage', feature: 'feature.finance_reports', input: financePolicyInput,
  handler: async ({ tenant, actor, input }) => ({ data: await setFinancePolicy(tenant, actor, input) }),
});
