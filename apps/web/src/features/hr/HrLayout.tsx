import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/sonner';
import { cn } from '@/lib/cn';
import { useHr } from './api/hooks';
import { resetSample, SAMPLES, type SampleName } from './api/sample-server';
import { MeContext } from './me';
import { Avatar, IconLink } from './ui/basics';
import { ActionMenu } from './ui/dialogs';
import { BrandMark, HrIcon, type HrIconName } from './ui/icons';
import { Loaded } from './ui/page';
import { useParam } from './ui/use-param';

type NavItem = { label: string; to: string; icon: HrIconName; also?: string[] };

const NAV: NavItem[] = [
  { label: 'Dashboard', to: '/hr', icon: 'home' },
  { label: 'Employees', to: '/hr/employees', icon: 'people' },
  { label: 'Attendance', to: '/hr/attendance', icon: 'clock' },
  { label: 'Shifts and roster', to: '/hr/roster', icon: 'calendar' },
  { label: 'Leave and permission', to: '/hr/leave', icon: 'sun' },
  { label: 'Approvals', to: '/hr/approvals', icon: 'check-circle' },
  { label: 'Payroll', to: '/hr/payroll', icon: 'file' },
  { label: 'Settings', to: '/hr/settings', icon: 'settings' },
];
const NAV_ITEM = 'flex h-10 items-center gap-3 rounded-hr-control px-3 transition-colors';

function Sidebar({ waiting }: { waiting: number }) {
  return (
    <aside className="flex w-[248px] shrink-0 flex-col gap-5 border-r border-hr-line bg-hr-surface px-4 py-5">
      <div className="flex items-center gap-2.5 px-2 text-hr-accent">
        <BrandMark />
        <span className="text-hr-ink">
          <span className="hr-sub-strong block">SoftdigitIMS</span>
          <span className="hr-foot block text-hr-muted">HR</span>
        </span>
      </div>
      <nav aria-label="HR" className="flex flex-1 flex-col gap-1">
        {NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/hr'}
            className={({ isActive }) => cn(NAV_ITEM, isActive ? 'hr-sub-strong bg-hr-accent-subtle text-hr-accent' : 'hr-sub hover:bg-hr-subtle [&>svg]:text-hr-muted')}
          >
            <HrIcon name={item.icon} size={20} />
            <span className="flex-1 whitespace-nowrap">{item.label}</span>
            {item.label === 'Approvals' && waiting > 0 && (
              <span className="hr-caption-strong inline-flex h-5 items-center rounded-full bg-hr-accent px-[7px] text-white" aria-label={`${waiting} waiting`}>{waiting}</span>
            )}
          </NavLink>
        ))}
      </nav>
      <Link to="/dashboard" className={cn(NAV_ITEM, 'hr-sub hover:bg-hr-subtle [&>svg]:text-hr-muted')}><HrIcon name="more" size={20} />All apps</Link>
    </aside>
  );
}

function TopBar({ company, name, waiting }: { company: string; name: string; waiting: number }) {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  return (
    <div className="flex h-16 shrink-0 items-center gap-4 border-b border-hr-line bg-hr-surface px-8">
      <div className="flex-1">
        <ActionMenu
          trigger={<button type="button" className="hr-sub-strong inline-flex items-center gap-4 rounded">{company}<HrIcon name="chevron-down" size={20} className="text-hr-muted" /></button>}
          label="Company"
          items={[{ label: company, checked: true, onSelect: () => undefined }]}
        />
      </div>
      <form
        role="search"
        onSubmit={(event) => { event.preventDefault(); navigate(`/hr/employees?q=${encodeURIComponent(search.trim())}`); }}
        className="flex h-[52px] w-[340px] items-center gap-2.5 rounded-hr-control border border-hr-control bg-hr-surface px-3.5 focus-within:border-hr-accent focus-within:shadow-[inset_0_0_0_1px_var(--color-hr-accent)]"
      >
        <HrIcon name="search" size={20} />
        <input
          type="search"
          aria-label="Search people, requests, payslips"
          placeholder="Search people, requests, payslips"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="hr-body w-full min-w-0 border-0 bg-transparent p-0 outline-none placeholder:text-hr-muted placeholder-shown:[&::-webkit-search-cancel-button]:hidden"
        />
      </form>
      <IconLink to="/help" icon="help" label="Help" />
      <IconLink to="/hr/approvals" icon="bell" label={waiting ? `${waiting} requests waiting` : 'No new notifications'} dot={waiting > 0} />
      <Link to="/profile" aria-label={`${name}, your profile`} className="rounded-full"><Avatar name={name} size={40} /></Link>
    </div>
  );
}

/** `?sample=payroll-review` and friends start the sample server from one of the drawn situations. */
function useSampleParam() {
  const [name] = useParam('sample');
  const queryClient = useQueryClient();
  const applied = useRef('');
  if (name !== applied.current && (SAMPLES as readonly string[]).includes(name)) {
    applied.current = name;
    resetSample(name as SampleName);
  }
  useEffect(() => { if (name) void queryClient.invalidateQueries({ queryKey: ['hr'] }); }, [name, queryClient]);
}

export function HrLayout() {
  useSampleParam();
  const me = useHr('me');
  const requests = useHr('requests');
  const waiting = requests.data?.filter((request) => request.status === 'waiting').length ?? 0;
  return (
    <div className="hr-root flex h-dvh min-w-[1180px] bg-hr-canvas">
      <Sidebar waiting={waiting} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Loaded query={me}>
          {(user) => (
            <MeContext.Provider value={user}>
              <TopBar company={user.company} name={user.name} waiting={waiting} />
              <main className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-8 py-6 [&>*]:shrink-0"><Outlet /></main>
            </MeContext.Provider>
          )}
        </Loaded>
      </div>
      <Toaster />
    </div>
  );
}
