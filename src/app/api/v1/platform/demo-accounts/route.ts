import { platformRoute } from '@/server/domains/platform/guard';
import { listDemoAccounts } from '@/server/domains/platform/demo-accounts';

/** GET /api/v1/platform/demo-accounts — ready demo accounts for every role (platform owner only). */
export const GET = platformRoute({
  platformCapability: 'platform.users.manage',
  handler: async () => ({ data: await listDemoAccounts() }),
});
