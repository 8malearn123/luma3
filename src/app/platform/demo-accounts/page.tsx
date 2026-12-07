import { platformPageCan } from '@/server/domains/platform/page-guard';
import { DeniedState } from '@/ui/components/feedback';
import { DemoAccountsPage } from '@/ui/platform/DemoAccounts';

export const metadata = { title: 'Demo accounts' };

export default async function Page() {
  if (!(await platformPageCan('platform.users.manage'))) return <DeniedState />;
  return <DemoAccountsPage />;
}
