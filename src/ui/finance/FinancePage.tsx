'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useI18n } from '@/i18n/client';
import { PageHeader, Tabs } from '../components/layout';
import { useAccess } from '../shell/access-context';
import { StepUpProvider } from '../policy/StepUp';
import { OverviewTab } from './OverviewTab';
import { ExpensesTab } from './ExpensesTab';
import { DocumentsTab, RefundsTab } from './DocumentsTab';
import { ExportsTab } from './ExportsTab';
import { PolicyTab } from './PolicyTab';
import { MarketplaceFeesTab } from './MarketplaceFeesTab';
import { ZatcaNotice } from '../business/ZatcaNotice';

const TABS = ['overview', 'policy', 'expenses', 'documents', 'refunds', 'exports', 'marketplace'] as const;
type Tab = (typeof TABS)[number];

export function FinancePage({ demo }: { demo: boolean }) {
  const { t } = useI18n();
  const access = useAccess();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const visible = TABS.filter((k) => (k !== 'refunds' || access.can('refunds.request', 'refunds.approve', 'finance.view')) && (k !== 'marketplace' || access.can('finance.view'))
    && (k !== 'policy' || (access.can('finance.view') && access.hasFeature('feature.finance_reports'))));
  const raw = sp.get('tab') as Tab | null;
  const tab: Tab = raw && visible.includes(raw) ? raw : 'overview';
  const setTab = (v: Tab) => {
    const u = new URLSearchParams(sp.toString());
    if (v === 'overview') u.delete('tab'); else u.set('tab', v);
    router.replace(`${pathname}${u.toString() ? `?${u}` : ''}`, { scroll: false });
  };
  const label = (k: Tab) => (k === 'overview' ? t('finance.tabs.report') : k === 'policy' ? t('fpolicy.tab') : t(`finance.tabs.${k}`));
  return (
    <StepUpProvider>
      <div>
        <PageHeader title={t('finance.title')} subtitle={t('fe.finance.subtitle', { tz: access.timezone })} />
        <ZatcaNotice className="mb-4" />
        <Tabs value={tab} onChange={setTab} items={visible.map((k) => ({ value: k, label: label(k) }))} />
        {tab === 'overview' ? <OverviewTab /> : null}
        {tab === 'policy' ? <PolicyTab /> : null}
        {tab === 'expenses' ? <ExpensesTab /> : null}
        {tab === 'documents' ? <DocumentsTab /> : null}
        {tab === 'refunds' ? <RefundsTab /> : null}
        {tab === 'exports' ? <ExportsTab /> : null}
        {tab === 'marketplace' ? <MarketplaceFeesTab /> : null}
      </div>
    </StepUpProvider>
  );
}
