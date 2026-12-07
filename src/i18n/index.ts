import { common } from './messages/common';
import { errors } from './messages/errors';
import { auth } from './messages/auth';
import { dashboard } from './messages/dashboard';
import { onboarding } from './messages/onboarding';
import { marketingSite } from './messages/marketing_site';
import { operations } from './messages/operations';
import { commerce } from './messages/commerce';
import { policy } from './messages/policy';
import { platform } from './messages/platform';
import { builder } from './messages/builder';
import { marketing } from './messages/marketing';
import { bookingsUi } from './messages/bookings_ui';
import { catalogTeamUi } from './messages/catalog_team_ui';
import { financeEngagementUi } from './messages/finance_engagement_ui';
import { payroll } from './messages/payroll';
import { hr } from './messages/hr';
import { market } from './messages/market';
import { admin } from './messages/admin';
import { customer } from './messages/customer';
import { business } from './messages/business';
import { expert } from './messages/expert';
import { loom } from './messages/loom';
import { loomMemory } from './messages/loom_memory';
import { loomPlanner } from './messages/loom_planner';
import { loomRadar } from './messages/loom_radar';
import { loomConnectors } from './messages/loom_connectors';
import { loomModels } from './messages/loom_models';
import { inventoryOps } from './messages/inventory_ops';
import { hosting } from './messages/hosting';
import { loomUx } from './messages/loom_ux';
import { workspaceMode } from './messages/workspace_mode';
import { workPlan } from './messages/work_plan';
import { seatsPolicy } from './messages/seats_policy';
import { dashboardCustom } from './messages/dashboard_custom';

/**
 * Translation dictionary. Arabic is the primary language; English mirrors it.
 * Each domain owns one file in ./messages exporting { ar, en } with identical
 * keys (checked by tests/unit/i18n.test.ts).
 */
export const dictionaries = [common, errors, auth, dashboard, onboarding, marketingSite, operations, commerce, policy, platform, builder, marketing, bookingsUi, catalogTeamUi, financeEngagementUi, payroll, hr, market, admin, customer, business, expert, loom, loomMemory, loomPlanner, loomRadar, loomConnectors, loomModels, inventoryOps, hosting, loomUx, workspaceMode, workPlan, seatsPolicy, dashboardCustom] as const;

export type Locale = 'ar' | 'en';
export const LOCALES: Locale[] = ['ar', 'en'];
export const dir = (l: Locale) => (l === 'ar' ? 'rtl' : 'ltr');

type Tree = { [k: string]: string | Tree };

function flatten(tree: Tree, prefix = '', out: Record<string, string> = {}) {
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out[key] = v;
    else flatten(v, key, out);
  }
  return out;
}

const flat: Record<Locale, Record<string, string>> = { ar: {}, en: {} };
for (const d of dictionaries) {
  Object.assign(flat.ar, flatten(d.ar as Tree));
  Object.assign(flat.en, flatten(d.en as Tree));
}

export function messagesFor(locale: Locale) {
  return flat[locale];
}

/** Interpolates {name} placeholders. Missing keys fall back to the other language, then the key. */
const pluralRules: Partial<Record<Locale, Intl.PluralRules>> = {};
/** `{ key: { zero?, one?, two?, few?, many?, other } }` messages are picked by `vars.n` (CLDR plural rules). */
function plural(locale: Locale, key: string, n: unknown): string | undefined {
  if (typeof n !== 'number') return undefined;
  const d = flat[locale];
  if (d[`${key}.other`] === undefined) return undefined;
  const cat = (pluralRules[locale] ??= new Intl.PluralRules(locale === 'ar' ? 'ar' : 'en')).select(n);
  return (n === 0 ? d[`${key}.zero`] : undefined) ?? d[`${key}.${cat}`] ?? d[`${key}.other`];
}

export function translate(locale: Locale, key: string, vars?: Record<string, string | number>): string {
  let s = flat[locale][key] ?? plural(locale, key, vars?.n) ?? flat[locale === 'ar' ? 'en' : 'ar'][key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

export type T = (key: string, vars?: Record<string, string | number>) => string;
export const makeT = (locale: Locale): T => (key, vars) => translate(locale, key, vars);

/** Picks a localized catalog field (name_ar/name_en) with fallback. */
export function pick(locale: Locale, ar?: string | null, en?: string | null) {
  return (locale === 'ar' ? ar || en : en || ar) ?? '';
}
