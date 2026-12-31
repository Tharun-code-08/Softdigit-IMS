import type { LucideIcon } from '@/components/ui/icons';
import {
  Banknote, BarChart3, Building2, Calendar, CreditCard, FileCheck, FileCheck2, HandCoins, LayoutDashboard,
  Receipt, Route, ScrollText, Settings, ShieldCheck, SlidersHorizontal, Sparkles, TrendingUp, Zap,
} from '@/components/ui/icons';
import { menuIcons } from '@/config/iconMap';
import type { AppId, ResolvedSection } from './types';

type SectionMeta = { label: string; icon: LucideIcon };

/**
 * Short sidebar names and distinct icons for the sections of Accounting, Compliance and
 * Admin, so their sidebars read like the Inventory one (Home, Stock, Buying…): one word
 * or two, one icon each. The same name heads the section's page tabs.
 */
const SECTION_META: Partial<Record<AppId, Record<string, SectionMeta>>> = {
  accounting: {
    overview: { label: 'Home', icon: LayoutDashboard },
    receivables: { label: 'Receivables', icon: FileCheck },
    payables: { label: 'Payables', icon: Receipt },
    'cash-bank': { label: 'Banking', icon: Banknote },
    ledger: { label: 'Ledger', icon: ScrollText },
    'assets-equity': { label: 'Assets', icon: Building2 },
    planning: { label: 'Budgets', icon: TrendingUp },
    'acc-reports': { label: 'Reports', icon: BarChart3 },
    setup: { label: 'Setup', icon: Settings },
  },
  crm: {
    'crm-my-day': { label: 'My day', icon: Calendar },
    'crm-leads': { label: 'Leads', icon: menuIcons.leads },
    'crm-calendar': { label: 'Calendar', icon: Calendar },
    'crm-people': { label: 'People', icon: menuIcons.customers },
    'crm-organisations': { label: 'Organisations', icon: Building2 },
    'crm-dashboard': { label: 'Dashboard', icon: BarChart3 },
    'crm-settings': { label: 'CRM settings', icon: Settings },
  },
  compliance: {
    'compliance-overview': { label: 'Home', icon: LayoutDashboard },
    gst: { label: 'GST', icon: FileCheck2 },
    tds: { label: 'TDS', icon: HandCoins },
    transport: { label: 'E-way bills', icon: Route },
  },
  hr: {
    'hr-people': { label: 'People', icon: menuIcons.employees },
    'hr-payroll': { label: 'Payroll', icon: menuIcons.payroll },
  },
  reports: {
    'reports-all': { label: 'Reports', icon: BarChart3 },
    'reports-enterprise': { label: 'Enterprise', icon: TrendingUp },
  },
  admin: {
    organisation: { label: 'Company', icon: Building2 },
    configuration: { label: 'Customize', icon: SlidersHorizontal },
    'automation-data': { label: 'Automation', icon: Zap },
    'security-health': { label: 'Security', icon: ShieldCheck },
    account: { label: 'Billing', icon: CreditCard },
  },
};

export function sectionMeta(app: AppId, section: Pick<ResolvedSection, 'id' | 'title' | 'icon'>): SectionMeta {
  const meta = SECTION_META[app]?.[section.id];
  if (meta) return meta;
  if (section.id === 'extensions') return { label: section.title, icon: Sparkles };
  return { label: section.title, icon: menuIcons[section.icon] };
}

/** Where a section's sidebar entry goes: its first page the user can open. */
export function sectionHome(section: ResolvedSection): string {
  return (section.links.find((link) => !link.locked) ?? section.links[0]).path;
}
