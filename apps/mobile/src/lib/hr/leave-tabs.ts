/** The pages of leave beside each other, by their address on the website, as in its leave/LeaveTabs. */
const TABS = [
  { address: '/hr/leave/requests', label: 'Requests' },
  { address: '/hr/leave/calendar', label: 'Calendar' },
  { address: '/hr/leave/away', label: 'Who is away' },
  { address: '/hr/leave/balances', label: 'Balances' },
  { address: '/hr/leave/permission', label: 'Permission' },
  { address: '/hr/leave/year-end', label: 'Year end' },
  { address: '/hr/leave/types', label: 'Leave types' },
] as const;
export type LeaveTab = (typeof TABS)[number]['address'];

/** `hasPermission`: the company has permission beside leave. */
export const leaveTabs = (hasPermission: boolean) => TABS.filter(({ address }) => hasPermission || address !== '/hr/leave/permission');

/** The settings of leave: its first day, and the limits of permission. */
export const LEAVE_SETTINGS = '/hr/settings/leave';
/** What everybody had when leave started here, from Excel. */
export const IMPORT_OPENING = '/hr/leave/balances/import';

/** The address on the website of one leave or permission. */
export const leavePath = (id: string) => `/hr/leave/requests?open=${encodeURIComponent(id)}`;
export const permissionPath = (id: string) => `/hr/leave/permission?open=${encodeURIComponent(id)}`;
