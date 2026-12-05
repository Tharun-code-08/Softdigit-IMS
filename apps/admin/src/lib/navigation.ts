/**
 * The admin's sections. A section appears here only once its screens have shipped (Control Center plan, release 1):
 * no empty "coming soon" pages.
 */
export type NavItem = { to: string; label: string };
export type NavGroup = { label: string; items: NavItem[] };

export const NAV_GROUPS: NavGroup[] = [
  { label: 'Overview', items: [{ to: '/overview', label: 'Overview' }] },
  { label: 'Customers', items: [{ to: '/tenants', label: 'Tenants' }, { to: '/users', label: 'Users' }, { to: '/support', label: 'Support' }] },
  { label: 'Billing', items: [{ to: '/revenue', label: 'Revenue' }] },
  { label: 'Operations', items: [{ to: '/usage', label: 'Operational usage' }] },
  { label: 'AI', items: [{ to: '/ai', label: 'Command center' }, { to: '/assistant-feedback', label: 'Assistant feedback' }] },
  { label: 'Communications', items: [{ to: '/emails', label: 'Email designs' }] },
  { label: 'Security', items: [{ to: '/support-access', label: 'Support access' }, { to: '/audit', label: 'Audit trail' }] },
];

/** A tenant's pages, grouped as the admin works through them. Paths are relative to /tenants/:companyId. */
export const TENANT_GROUPS: { label: string; items: { path: string; label: string }[] }[] = [
  {
    label: 'Account',
    items: [
      { path: '', label: 'Overview' },
      { path: 'people', label: 'People' },
      { path: 'support-access', label: 'Support access' },
      { path: 'usage', label: 'Usage' },
      { path: 'ai-allowance', label: 'AI allowance' },
    ],
  },
  {
    label: 'Billing & lifecycle',
    items: [
      { path: 'billing', label: 'Billing' },
      { path: 'lifecycle', label: 'Lifecycle & notes' },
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
  {
    label: 'Workflow',
    items: [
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
