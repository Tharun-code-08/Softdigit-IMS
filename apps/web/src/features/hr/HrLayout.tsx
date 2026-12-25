import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import { useQueryClient } from '@tanstack/react-query';
import { ApplicationLauncher } from '@/components/ApplicationLauncher';
import { ShellNotices } from '@/components/ShellNotices';
import { SupportChat } from '@/components/support/SupportChat';
import { Toaster } from '@/components/ui/sonner';
import { useApprovalCounts } from '@/hooks/use-hr-approvals';
import { useHrNoticeAvailable } from '@/hooks/use-hr-notice';
import { useHrSettings } from '@/hooks/use-hr-settings';
import { useHrSetupAvailable } from '@/hooks/use-hr-setup';
import { useLeaveAvailable } from '@/hooks/use-leave';
import { useMeConfigSync } from '@/hooks/use-me-config';
import { useUnreadNotificationCount } from '@/hooks/use-notification-feed';
import { useSignOut } from '@/hooks/use-sign-out';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { doorCodeOf, useHrClosed, useHrDoor } from '@/lib/hr-door';
import { useLauncherStore } from '@/lib/apps/launcher-store';
import { hasPermission } from '@/lib/permissions';
import { worksOnlyForHr } from '@/lib/roles';
import { useSupportStore } from '@/lib/support-store';
import { activeWorkspace, switchWorkspace } from '@/lib/workspaces';
import { useAuthStore } from '@/store/authStore';
import { lockHr } from './door/hr-access';
import { HrDoor } from './door/HrDoor';
import { PAGE_ID } from './door/LockScreen';
import { useHrCan, useNeedsRolesPage } from './door/use-hr-can';
import { Avatar, IconButton, IconLink } from './ui/basics';
import { ActionMenu } from './ui/dialogs';
import { BrandMark, HrIcon, type HrIconName } from './ui/icons';

/** Who and what the made-up pages are about. The real pages take it from the session. */
type Sample = { company: string; name: string };

type NavItem = {
  label: string;
  to: string;
  icon: HrIconName;
  /** The permission the page needs. */
  needs?: string;
  /** Has no server yet, so it is in development only. */
  sample?: true;
  /** Needs attendance switched on for the company. */
  attendance?: true;
  /** Stands in for the entry of the same name that needs attendance. */
  withoutAttendance?: true;
  /** For the Owner and HR alone, where there is an HR role. */
  hr?: true;
  /** Needs leave switched on for the company. */
  leave?: true;
  /** Needs the privacy notice switched on for the company. */
  notice?: true;
  /** For the Owner, where there is an HR role to give or to take away. */
  owner?: true;
  /** Needs what the settings need: the switch `hr-people`. */
  settings?: true;
  /** Pages below this one that have entries of their own. */
  except?: string[];
};

const APPROVALS = '/hr/approvals';
const NAV: NavItem[] = [
  { label: 'Home', to: '/hr', icon: 'home', needs: 'employee:write', settings: true, hr: true },
  { label: 'Employees', to: '/hr/employees', icon: 'people' },
  { label: 'Attendance', to: '/hr/attendance', icon: 'clock', needs: 'employee:write', attendance: true, hr: true },
  { label: 'Shifts and roster', to: '/hr/roster', icon: 'calendar', needs: 'employee:read', attendance: true },
  { label: 'Leave', to: '/hr/leave', icon: 'sun', needs: 'employee:write', leave: true, hr: true, except: ['/hr/leave/requests', '/hr/leave/calendar', '/hr/leave/permission'] },
  { label: 'Leave and permission', to: '/hr/leave/requests', icon: 'sun', sample: true },
  { label: 'Approvals', to: APPROVALS, icon: 'check-circle', needs: 'employee:write', attendance: true, hr: true },
  { label: 'Payroll', to: '/hr/payroll', icon: 'file', needs: 'payroll:read' },
  { label: 'Reports', to: '/hr/reports', icon: 'chart', needs: 'employee:write', attendance: true, hr: true },
  { label: 'Reports', to: '/hr/reports/joiners-and-leavers', icon: 'chart', needs: 'employee:write', withoutAttendance: true, settings: true, hr: true },
  { label: 'Change history', to: '/hr/history', icon: 'refresh', needs: 'employee:write' },
  { label: 'Privacy notice', to: '/hr/settings/privacy-notice', icon: 'shield', needs: 'employee:write', notice: true },
  { label: 'Roles', to: '/hr/settings/roles', icon: 'lock', owner: true },
  { label: 'Settings', to: '/hr/settings', icon: 'settings', needs: 'employee:write', settings: true, except: ['/hr/settings/privacy-notice', '/hr/settings/roles'] },
  { label: 'Setup list', to: '/hr/setup', icon: 'check', needs: 'employee:write', settings: true, hr: true },
];
const NAV_ITEM = 'flex h-10 items-center gap-3 rounded-hr-control px-3 transition-colors';

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const user = useAuthStore((s) => s.user);
  const attendance = useHrSetupAvailable(hasPermission(user, 'employee:read'));
  // Locked is not switched off.
  const attendanceOn = attendance.data === true || doorCodeOf(attendance.error) !== null;
  const notice = useHrNoticeAvailable(hasPermission(user, 'employee:write'));
  const noticeOn = notice.data === true || doorCodeOf(notice.error) !== null;
  const leave = useLeaveAvailable(hasPermission(user, 'employee:write'));
  const leaveOn = leave.data?.available === true || doorCodeOf(leave.error) !== null;
  const needsRolesPage = useNeedsRolesPage();
  const settings = useHrSettings(hasPermission(user, 'employee:write'));
  const settingsOn = !!settings.data || doorCodeOf(settings.error) !== null;
  const { changePeople } = useHrCan();
  // How much waits is about people, so behind the lock nothing asks for it or shows it.
  const isClosed = useHrClosed() !== null;
  const counts = useApprovalCounts({ enabled: !isClosed && attendance.data === true && changePeople && hasPermission(user, 'employee:write') });
  const waiting = isClosed ? 0 : counts.data?.total ?? 0;
  const { pathname } = useLocation();
  const items = NAV.filter((item) => {
    if (item.sample) return import.meta.env.DEV;
    if (item.owner) return needsRolesPage;
    return (!item.hr || changePeople) && (!item.attendance || attendanceOn) && (!item.withoutAttendance || (attendance.data === false && !attendanceOn)) && (!item.leave || leaveOn) && (!item.notice || noticeOn) && (!item.settings || settingsOn) && (!item.needs || hasPermission(user, item.needs));
  });
  return (
    <>
      <SwitchApp name="HRMS. Switch app" className="flex items-center gap-2.5 rounded-hr-control px-2 text-left text-hr-accent" onPress={onNavigate}>
        <BrandMark />
        <span className="flex-1 text-hr-ink">
          <span className="hr-sub-strong block">SoftdigitIMS</span>
          <span className="hr-foot block text-hr-muted">HRMS</span>
        </span>
        {user && !worksOnlyForHr(user) && <HrIcon name="chevron-down" size={20} className="shrink-0 text-hr-muted" />}
      </SwitchApp>
      <nav aria-label="HR" className="flex flex-1 flex-col gap-1">
        {items.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/hr'}
            aria-current={item.except?.includes(pathname) ? false : 'page'}
            onClick={onNavigate}
            className={({ isActive }) => cn(NAV_ITEM, isActive && !item.except?.includes(pathname) ? 'hr-sub-strong bg-hr-accent-subtle text-hr-accent' : 'hr-sub hover:bg-hr-subtle [&>svg]:text-hr-muted')}
          >
            <HrIcon name={item.icon} size={20} />
            <span className="flex-1 whitespace-nowrap">{item.label}</span>
            {item.to === APPROVALS && waiting > 0 && (
              <span className="hr-caption-strong inline-flex h-5 items-center rounded-full bg-hr-accent px-[7px] text-white" aria-label={`${waiting} waiting`}>{waiting}</span>
            )}
          </NavLink>
        ))}
      </nav>
      {!worksOnlyForHr(user) && <SwitchApp className={cn(NAV_ITEM, 'hr-sub hover:bg-hr-subtle [&>svg]:text-hr-muted')} onPress={onNavigate}><HrIcon name="more" size={20} />Switch app</SwitchApp>}
    </>
  );
}

/** Opens the switcher of the site: Inventory, Accounting, Compliance, HRMS, Reports. The made-up pages have no sign-in and so none. */
function SwitchApp({ name, className, onPress, children }: { name?: string; className: string; onPress?: () => void; children: ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const setOpen = useLauncherStore((s) => s.setOpen);
  if (!user) return <Link to="/dashboard" className={className}>{children}</Link>;
  // Somebody who works only for HR has no other app.
  if (worksOnlyForHr(user)) return <Link to="/hr" className={className} onClick={onPress}>{children}</Link>;
  return <button type="button" aria-label={name} aria-haspopup="dialog" className={className} onClick={() => { onPress?.(); setOpen(true); }}>{children}</button>;
}

/** The navigation of narrow windows and phones. */
function MenuDrawer({ onClose }: { onClose: () => void }) {
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-hr-scrim/40" />
        <Dialog.Content className="hr-root fixed inset-y-0 left-0 z-[60] flex w-[280px] max-w-[85vw] flex-col gap-5 overflow-y-auto bg-hr-surface px-4 py-5 outline-none">
          <Dialog.Title className="sr-only">HR menu</Dialog.Title>
          <Dialog.Description className="sr-only">The pages of HR</Dialog.Description>
          <Navigation onNavigate={onClose} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The company, with the others this person works in. */
function CompanyMenu({ company }: { company: string }) {
  const workspaces = useAuthStore((s) => s.user?.workspaces) ?? [];
  const queryClient = useQueryClient();
  if (workspaces.length < 2) return <span className="hr-sub-strong block truncate">{company}</span>;
  const choose = async (companyId: string) => {
    try {
      await switchWorkspace(companyId, queryClient);
    } catch (err) {
      showActionError({ message: getApiErrorMessage(err, 'Could not switch the company. Try again.') });
    }
  };
  return (
    <ActionMenu
      trigger={<button type="button" className="hr-sub-strong inline-flex max-w-full items-center gap-3 rounded"><span className="truncate">{company}</span><HrIcon name="chevron-down" size={20} className="shrink-0 text-hr-muted" /></button>}
      label="Company"
      items={workspaces.map((w) => ({ label: w.companyName, checked: w.active, onSelect: () => { if (!w.active) void choose(w.companyId); } }))}
    />
  );
}

function AccountMenu({ name }: { name: string }) {
  const navigate = useNavigate();
  const openSupport = useSupportStore((s) => s.setOpen);
  const hrAlone = useAuthStore((s) => worksOnlyForHr(s.user));
  const { signOut } = useSignOut();
  return (
    <ActionMenu
      trigger={<button type="button" aria-label={`${name}, account menu`} className="shrink-0 rounded-full"><Avatar name={name} size={40} /></button>}
      label={name}
      items={[
        { label: 'My profile', icon: 'people', onSelect: () => navigate('/settings') },
        ...(hrAlone ? [] : [
          { label: 'Help and support', icon: 'help' as const, onSelect: () => navigate('/help') },
          { label: 'Support chat', icon: 'phone' as const, onSelect: () => openSupport(true) },
        ]),
        { label: 'Sign out', icon: 'logout', danger: true, onSelect: () => void signOut() },
      ]}
    />
  );
}

/** Only for somebody who can open it again with a code. */
function LockButton() {
  const applies = useHrDoor((s) => s.access?.applies ?? false);
  return applies && <IconButton icon="lock" label="Lock HR now" onClick={() => void lockHr()} />;
}

function PeopleSearch() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  return (
    <form
      role="search"
      onSubmit={(event) => { event.preventDefault(); navigate(`/hr/employees?search=${encodeURIComponent(search.trim())}`); }}
      className="hr-field hidden h-[52px] w-[340px] items-center gap-2.5 rounded-hr-control border bg-hr-surface px-3.5 lg:flex"
    >
      <HrIcon name="search" size={20} />
      <input
        type="search"
        aria-label="Search people"
        placeholder="Search people"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        className="hr-body w-full min-w-0 border-0 bg-transparent p-0 outline-none placeholder:text-hr-muted placeholder-shown:[&::-webkit-search-cancel-button]:hidden"
      />
    </form>
  );
}

/** The frame of every HR page. `sample` is for the made-up pages, which open without a sign-in. */
export function HrLayout({ sample, children }: { sample?: Sample; children?: ReactNode }) {
  const user = useAuthStore((s) => s.user);
  /** Whether this person may open more than HR and their own account. */
  const hasOtherApps = Boolean(user) && !worksOnlyForHr(user);
  const { pathname } = useLocation();
  // Loads /me/config, so the pages follow the company's module settings.
  useMeConfigSync();
  const unread = useUnreadNotificationCount(Boolean(user)).data ?? 0;
  const [menuOpen, setMenuOpen] = useState(false);
  // The page scrolls inside the frame, so the browser does not go back to the top by itself.
  const page = useRef<HTMLElement>(null);
  useEffect(() => { page.current?.scrollTo?.(0, 0); }, [pathname]);
  const name = sample?.name || user?.name || 'Account';
  const company = sample?.company || activeWorkspace(user?.workspaces)?.companyName || 'HR';
  const content = children ?? <Outlet />;
  return (
    <div className="hr-root flex h-dvh bg-hr-canvas print:h-auto">
      <aside className="hidden w-[248px] shrink-0 flex-col gap-5 overflow-y-auto border-r border-hr-line bg-hr-surface px-4 py-5 lg:flex print:hidden"><Navigation /></aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-2 border-b border-hr-line bg-hr-surface px-4 sm:gap-4 lg:px-8 print:hidden">
          <IconButton icon="menu" label="Open the HR menu" className="lg:hidden" onClick={() => setMenuOpen(true)} />
          {hasOtherApps && <ApplicationLauncher />}
          <div className="min-w-0 flex-1">{sample ? <span className="hr-sub-strong block truncate">{company}</span> : <CompanyMenu company={company} />}</div>
          <PeopleSearch />
          {!sample && <LockButton />}
          <IconLink to="/notifications" icon="bell" label={unread ? `Notifications, ${unread} unread` : 'Notifications'} dot={unread > 0} />
          <AccountMenu name={name} />
        </header>
        <main ref={page} id={PAGE_ID} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto px-4 py-5 outline-none lg:px-8 lg:py-6">
          {/* The notices follow the site's dark theme, the HR pages are always light: so they bring their own background. */}
          {user && <div className="rounded-lg dark:bg-background"><ShellNotices /></div>}
          <div className="mt-2 flex flex-col gap-5">{sample ? content : <HrDoor>{content}</HrDoor>}</div>
        </main>
      </div>
      {menuOpen && <MenuDrawer onClose={() => setMenuOpen(false)} />}
      {hasOtherApps && <SupportChat />}
      <Toaster />
    </div>
  );
}
