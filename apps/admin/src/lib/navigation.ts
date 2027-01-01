import type { IconName } from '@/components/ui/icons';

/**
 * The admin's sections. A section appears here only once its screens have shipped (Control Center plan, release 1):
 * no empty "coming soon" pages.
 */
export type NavItem = { to: string; label: string };
export type NavGroup = { label: string; icon: IconName; items: NavItem[] };

export const NAV_GROUPS: NavGroup[] = [
  { label: 'Overview', icon: 'overview', items: [{ to: '/overview', label: 'Overview' }] },
  { label: 'Customers', icon: 'customers', items: [{ to: '/tenants', label: 'Tenants' }, { to: '/health', label: 'Shop health' }, { to: '/users', label: 'Users' }, { to: '/support', label: 'Support' }, { to: '/leads', label: 'Leads' }, { to: '/number-requests', label: 'Number requests' }, { to: '/account-deletions', label: 'Account deletions' }] },
  { label: 'Billing', icon: 'billing', items: [{ to: '/revenue', label: 'Revenue' }, { to: '/invoice-register', label: 'Invoice register' }, { to: '/plans', label: 'Plans' }, { to: '/coupons', label: 'Coupons' }, { to: '/pricing-switchover', label: 'Pricing switch-over' }] },
  {
    label: 'Operations',
    icon: 'operations',
    items: [
      { to: '/operations', label: 'System health' },
      { to: '/operations/queues', label: 'Queues and jobs' },
      { to: '/operations/alerts', label: 'Alerts' },
      { to: '/operations/schedules', label: 'Schedules' },
      { to: '/operations/releases', label: 'Releases & backups' },
      { to: '/usage', label: 'Operational usage' },
      { to: '/incidents', label: 'Incidents' },
      { to: '/maintenance', label: 'Maintenance' },
    ],
  },
  { label: 'AI & features', icon: 'platform', items: [{ to: '/ai', label: 'AI command center' }, { to: '/assistant-feedback', label: 'Assistant feedback' }, { to: '/feature-flags', label: 'Feature flags' }] },
  {
    label: 'Communications',
    icon: 'communications',
    items: [
      { to: '/communications/no-reply', label: 'No-reply mail' },
      { to: '/communications/people', label: 'People' },
      { to: '/communications/deliveries', label: 'Deliveries' },
      { to: '/communications/suppressions', label: 'Suppressions' },
      { to: '/communications/workspace-mail', label: 'Workspace mail' },
      { to: '/communications/campaigns', label: 'Campaigns' },
      { to: '/communications/automated', label: 'Automated emails' },
      { to: '/emails', label: 'Email designs' },
    ],
  },
  { label: 'Security', icon: 'security', items: [{ to: '/security', label: 'Security events' }, { to: '/support-access', label: 'Support access' }, { to: '/audit', label: 'Audit trail' }] },
];

/** A workspace's pages as tabs. A tab opens its first page; the rest sit in a second row under it. */
export const TENANT_GROUPS: { label: string; items: { path: string; label: string }[] }[] = [
  {
    label: 'Overview',
    items: [
      { path: '', label: 'Overview' },
    ],
  },
  {
    label: 'People & access',
    items: [
      { path: 'people', label: 'People' },
      { path: 'support-access', label: 'Support access' },
    ],
  },
  {
    label: 'Plan & usage',
    items: [
      { path: 'billing', label: 'Billing' },
      { path: 'plan-features', label: 'Plan features' },
      { path: 'enterprise', label: 'Enterprise' },
      { path: 'lifecycle', label: 'Lifecycle & notes' },
      { path: 'usage', label: 'Usage' },
      { path: 'limits', label: 'Limits' },
      { path: 'ai-allowance', label: 'AI allowance' },
    ],
  },
  {
    label: 'Configuration',
    items: [
      { path: 'modules', label: 'Modules' },
      { path: 'custom-fields', label: 'Custom fields' },
      { path: 'templates', label: 'Templates & files' },
      { path: 'features', label: 'Feature flags' },
      { path: 'effective', label: 'Effective config' },
    ],
  },
  { label: 'CRM', items: [{ path: 'crm', label: 'CRM' }] },
  {
    label: 'Workflow',
    items: [
      { path: 'workflows', label: 'Workflows & versions' },
      { path: 'approval-chain', label: 'Approval chain' },
      { path: 'policies', label: 'Policies' },
    ],
  },
  {
    label: 'Releases',
    items: [
      { path: 'publish', label: 'Preview & publish' },
      { path: 'versions', label: 'Versions' },
      { path: 'audit', label: 'Audit log' },
    ],
  },
];
