import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import { useQueryClient } from '@tanstack/react-query';
import { ApplicationLauncher } from '@/components/ApplicationLauncher';
import { BrandLogo } from '@/components/BrandLogo';
import { ShellNotices } from '@/components/ShellNotices';
import { SupportChat } from '@/components/support/SupportChat';
import { AppLauncher, Menu } from '@/components/ui/icons';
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
import { doorCodeOf, useHrClosed } from '@/lib/hr-door';
import { useLauncherStore } from '@/lib/apps/launcher-store';
import { hasPermission } from '@/lib/permissions';
import { roleDisplayLabel, worksOnlyForHr } from '@/lib/roles';
import { prefersCompactSidebar, readSidebarChoice, saveSidebarChoice } from '@/lib/sidebar-choice';
import { useSupportStore } from '@/lib/support-store';
import { activeWorkspace, switchWorkspace } from '@/lib/workspaces';
import { useAuthStore } from '@/store/authStore';
import { useThemeStore } from '@/store/themeStore';
import { HrDoor } from './door/HrDoor';
import { PAGE_ID } from './door/LockScreen';
import { useHrCan, useNeedsRolesPage } from './door/use-hr-can';
import { Avatar, IconButton, IconLink } from './ui/basics';
import { ActionMenu } from './ui/dialogs';
import { HrIcon, type HrIconName } from './ui/icons';

type NavItem = {
  label: string;
  to: string;
  icon: HrIconName;
  /** The permission the page needs. */
  needs?: string;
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
  /** Needs a company that closes its months. */
  months?: true;
  /** Pages below this one that have entries of their own. */
  except?: string[];
};

const APPROVALS = '/hr/approvals';
const NAV: NavItem[] = [
  { label: 'Home', to: '/hr', icon: 'home', needs: 'employee:write', settings: true, hr: true },
  { label: 'Employees', to: '/hr/employees', icon: 'people' },
  { label: 'Attendance', to: '/hr/attendance', icon: 'clock', needs: 'employee:write', attendance: true, hr: true },
  { label: 'Shifts and roster', to: '/hr/roster', icon: 'calendar', needs: 'employee:read', attendance: true },
  { label: 'Leave', to: '/hr/leave', icon: 'sun', needs: 'employee:write', leave: true, hr: true },
  { label: 'Approvals', to: APPROVALS, icon: 'check-circle', needs: 'employee:write', attendance: true, hr: true },
  { label: 'Month close', to: '/hr/month-close', icon: 'lock', needs: 'employee:write', months: true, hr: true },
  { label: 'Payroll', to: '/hr/payroll', icon: 'file', needs: 'payroll:read' },
  { label: 'Reports', to: '/hr/reports', icon: 'chart', needs: 'employee:write', attendance: true, hr: true },
  { label: 'Reports', to: '/hr/reports/joiners-and-leavers', icon: 'chart', needs: 'employee:write', withoutAttendance: true, settings: true, hr: true },
  { label: 'Change history', to: '/hr/history', icon: 'refresh', needs: 'employee:write' },
  { label: 'Privacy notice', to: '/hr/settings/privacy-notice', icon: 'shield', needs: 'employee:write', notice: true },
  { label: 'Roles', to: '/hr/settings/roles', icon: 'lock', owner: true },
  { label: 'Settings', to: '/hr/settings', icon: 'settings', needs: 'employee:write', settings: true, except: ['/hr/settings/privacy-notice', '/hr/settings/roles'] },
  { label: 'Setup list', to: '/hr/setup', icon: 'check', needs: 'employee:write', settings: true, hr: true },
];
/** Inventory's sidebar, with the pages of HR in it. */
function Navigation({ mini = false, onNavigate, onToggle, toggleLabel }: { mini?: boolean; onNavigate?: () => void; onToggle: () => void; toggleLabel: string }) {
  const user = useAuthStore((s) => s.user);
  const attendance = useHrSetupAvailable(hasPermission(user, 'employee:read'));
  // Closed is not switched off.
  const attendanceOn = attendance.data === true || doorCodeOf(attendance.error) !== null;
  const notice = useHrNoticeAvailable(hasPermission(user, 'employee:write'));
  const noticeOn = notice.data === true || doorCodeOf(notice.error) !== null;
  const leave = useLeaveAvailable(hasPermission(user, 'employee:write'));
  const leaveOn = leave.data?.available === true || doorCodeOf(leave.error) !== null;
  const needsRolesPage = useNeedsRolesPage();
  const settings = useHrSettings(hasPermission(user, 'employee:write'));
  const settingsOn = !!settings.data || doorCodeOf(settings.error) !== null;
  const closesMonths = settings.data?.some(({ key }) => key === 'CLOSE_FROM') ?? false;
  const { changePeople } = useHrCan();
  // How much waits is about people, so behind a closed door nothing asks for it or shows it.
  const isClosed = useHrClosed() !== null;
  const counts = useApprovalCounts({ enabled: !isClosed && attendance.data === true && changePeople && hasPermission(user, 'employee:write') });
  const waiting = isClosed ? 0 : counts.data?.total ?? 0;
  const { pathname } = useLocation();
  const items = NAV.filter((item) => {
    if (item.owner) return needsRolesPage;
    return (!item.hr || changePeople) && (!item.attendance || attendanceOn) && (!item.withoutAttendance || (attendance.data === false && !attendanceOn)) && (!item.leave || leaveOn) && (!item.notice || noticeOn) && (!item.settings || settingsOn) && (!item.months || closesMonths) && (!item.needs || hasPermission(user, item.needs));
  });
  const otherApps = Boolean(user) && !worksOnlyForHr(user);
  return (
    <>
      <div className="simple-sidebar-brand">
        <button type="button" className="simple-menu-button" aria-label={toggleLabel} title={toggleLabel} onClick={onToggle}>
          <Menu size={20} aria-hidden="true" />
        </button>
        {!mini && <><BrandLogo size={28} iconOnly /><span className="truncate text-sm font-semibold">SoftdigitIMS</span></>}
      </div>
      <nav aria-label="HR" className="simple-main-nav">
        {!mini && (
          <SwitchApp name="HRMS. Switch app" className="app-sidebar-title" onPress={onNavigate}>
            <span>HRMS</span>
            {otherApps && <AppLauncher size={15} aria-hidden="true" />}
          </SwitchApp>
        )}
        {items.map((item) => {
          const count = item.to === APPROVALS ? waiting : 0;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/hr'}
              aria-current={item.except?.includes(pathname) ? false : 'page'}
              onClick={onNavigate}
              title={mini ? item.label : undefined}
              className={({ isActive }) => cn('simple-nav-link relative', isActive && !item.except?.includes(pathname) && 'active', mini && 'mini')}
            >
              <HrIcon name={item.icon} size={mini ? 22 : 20} />
              {mini ? <span className="simple-mini-label">{item.label}</span> : <span className="flex-1"><strong>{item.label}</strong></span>}
              {count > 0 && (
                <span className={cn('hr-caption-strong inline-flex h-5 items-center rounded-full bg-hr-accent px-[7px] text-primary-foreground', mini && 'absolute right-1 top-1')} aria-label={`${count} waiting`}>{count}</span>
              )}
            </NavLink>
          );
        })}
      </nav>
      {otherApps && (
        <div className="simple-sidebar-footer">
          <SwitchApp className={cn('simple-footer-link', mini && 'mini')} onPress={onNavigate}>
            <HrIcon name="more" size={18} /><span className={mini ? 'simple-mini-label' : undefined}>Switch app</span>
          </SwitchApp>
          <Link to="/help" className={cn('simple-footer-link', mini && 'mini')} onClick={onNavigate}>
            <HrIcon name="help" size={18} /><span className={mini ? 'simple-mini-label' : undefined}>Help</span>
          </Link>
        </div>
      )}
    </>
  );
}

/** Opens the switcher of the site: Inventory, Accounting, Compliance, HRMS, Reports. */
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
        <Dialog.Content className="hr-root workspace-shell fixed inset-y-0 left-0 z-[60] flex w-[280px] max-w-[85vw] outline-none">
          <Dialog.Title className="sr-only">HR menu</Dialog.Title>
          <Dialog.Description className="sr-only">The pages of HR</Dialog.Description>
          <aside data-sidebar-mode="drawer" className="sidebar simple-sidebar flex w-full flex-col border-r border-border bg-card shadow-2xl">
            <Navigation onNavigate={onClose} onToggle={onClose} toggleLabel="Close navigation" />
          </aside>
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
  const role = useAuthStore((s) => roleDisplayLabel(s.user?.role));
  const dark = useThemeStore((s) => s.resolved === 'dark');
  const toggleTheme = useThemeStore((s) => s.toggle);
  const { signOut } = useSignOut();
  return (
    <ActionMenu
      trigger={(
        <button type="button" aria-label={`${name}, account menu`} className="flex shrink-0 items-center gap-2 rounded-xl p-1.5 hover:bg-hr-subtle">
          <Avatar name={name} />
          <span className="hidden text-left md:block">
            <span className="block text-sm font-medium leading-tight">{name}</span>
            <span className="block text-xs text-hr-muted">{role}</span>
          </span>
          <HrIcon name="chevron-down" size={16} className="hidden text-hr-muted md:block" />
        </button>
      )}
      label={name}
      items={[
        { label: 'My profile', icon: 'people', onSelect: () => navigate('/settings') },
        ...(hrAlone ? [] : [
          { label: 'Help and support', icon: 'help' as const, onSelect: () => navigate('/help') },
          { label: 'Support chat', icon: 'phone' as const, onSelect: () => openSupport(true) },
        ]),
        { label: 'Dark mode', checked: dark, onSelect: toggleTheme },
        { label: 'Sign out', icon: 'logout', danger: true, onSelect: () => void signOut() },
      ]}
    />
  );
}

function PeopleSearch() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  return (
    <form
      role="search"
      onSubmit={(event) => { event.preventDefault(); navigate(`/hr/employees?search=${encodeURIComponent(search.trim())}`); }}
      className="hr-field hidden h-9 w-64 items-center gap-2 rounded-hr-control border bg-hr-surface px-3 lg:flex"
    >
      <HrIcon name="search" size={16} className="text-hr-muted" />
      <input
        type="search"
        aria-label="Search people"
        placeholder="Search people"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        className="hr-body w-full min-w-0 border-0 bg-transparent p-0 text-hr-ink outline-none placeholder:text-hr-muted focus:ring-0 placeholder-shown:[&::-webkit-search-cancel-button]:hidden"
      />
    </form>
  );
}

/** The full or the mini sidebar, as chosen in Inventory: one choice for the whole site. */
function useSidebarMini() {
  const [mini, setMini] = useState(() => readSidebarChoice() ?? prefersCompactSidebar());
  return [mini, (next: boolean) => { saveSidebarChoice(next); setMini(next); }] as const;
}

/** The frame of every HR page. */
export function HrLayout({ children }: { children?: ReactNode }) {
  const user = useAuthStore((s) => s.user);
  /** Whether this person may open more than HR and their own account. */
  const hasOtherApps = Boolean(user) && !worksOnlyForHr(user);
  const { pathname } = useLocation();
  // Loads /me/config, so the pages follow the company's module settings.
  useMeConfigSync();
  const unread = useUnreadNotificationCount(Boolean(user)).data ?? 0;
  const [menuOpen, setMenuOpen] = useState(false);
  const [mini, setMini] = useSidebarMini();
  // The page scrolls inside the frame, so the browser does not go back to the top by itself.
  const page = useRef<HTMLElement>(null);
  useEffect(() => { page.current?.scrollTo?.(0, 0); }, [pathname]);
  const name = user?.name || 'Account';
  const company = activeWorkspace(user?.workspaces)?.companyName || 'HR';
  const content = children ?? <Outlet />;
  return (
    <div className="hr-root flex h-dvh bg-hr-canvas print:h-auto">
      <div className="workspace-shell hidden shrink-0 md:flex print:hidden">
        <aside data-sidebar-mode={mini ? 'mini' : 'full'} className={cn('sidebar simple-sidebar flex h-full flex-col border-r border-border bg-card transition-[width] duration-200 ease-out', mini ? 'is-mini w-[72px]' : 'w-[240px]')}>
          <Navigation mini={mini} onToggle={() => setMini(!mini)} toggleLabel={mini ? 'Expand sidebar' : 'Collapse sidebar'} />
        </aside>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-2 border-b border-hr-line bg-hr-surface px-4 sm:gap-3 sm:px-6 print:hidden">
          <IconButton icon="menu" label="Open the HR menu" className="md:hidden" onClick={() => setMenuOpen(true)} />
          {hasOtherApps && <ApplicationLauncher />}
          <div className="min-w-0 flex-1"><CompanyMenu company={company} /></div>
          <PeopleSearch />
          <IconLink to="/notifications" icon="bell" label={unread ? `Notifications, ${unread} unread` : 'Notifications'} dot={unread > 0} />
          <AccountMenu name={name} />
        </header>
        <main ref={page} id={PAGE_ID} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto p-4 outline-none sm:p-6">
          <div className="mx-auto w-full max-w-[1400px]">
            {user && <ShellNotices />}
            <div className="flex flex-col gap-4"><HrDoor>{content}</HrDoor></div>
          </div>
        </main>
      </div>
      {menuOpen && <MenuDrawer onClose={() => setMenuOpen(false)} />}
      {hasOtherApps && <SupportChat />}
      <Toaster />
    </div>
  );
}
