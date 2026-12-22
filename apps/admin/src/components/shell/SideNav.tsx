import clsx from 'clsx';
import { useEffect, useId } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { Icon } from '@/components/ui/icons';
import { NAV_GROUPS, type NavGroup, type NavItem } from '@/lib/navigation';

const NESTED_PARENTS = new Set(
  NAV_GROUPS.flatMap((group) => group.items)
    .filter((a, _i, all) => all.some((b) => b.to.startsWith(`${a.to}/`)))
    .map((a) => a.to),
);

const holds = (group: NavGroup, pathname: string) => group.items.some((item) => pathname === item.to || pathname.startsWith(`${item.to}/`));

/** Which groups the admin opened or closed by hand, remembered in this browser. Shared by the sidebar and the phone menu. */
const useNavGroups = create<{ open: Record<string, boolean>; set: (label: string, open: boolean | undefined) => void }>()(
  persist(
    (set) => ({
      open: {},
      set: (label, open) =>
        set((state) => {
          const next = { ...state.open };
          if (open === undefined) delete next[label];
          else next[label] = open;
          return { open: next };
        }),
    }),
    { name: 'softdigit-admin-nav', storage: createJSONStorage(() => localStorage) },
  ),
);

function Item({ item, onNavigate, inset }: { item: NavItem; onNavigate?: () => void; inset?: boolean }) {
  return (
    <NavLink
      to={item.to}
      // Exact match only where another item lives under this path (System health vs Queues and jobs);
      // elsewhere a detail page such as /tenants/:id keeps its section highlighted.
      end={NESTED_PARENTS.has(item.to)}
      onClick={onNavigate}
      className={({ isActive }) =>
        clsx('block rounded-md py-1.5 pr-2', inset ? 'pl-8' : 'pl-2', isActive ? 'bg-accent font-medium text-accent-foreground' : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900')
      }
    >
      {item.label}
    </NavLink>
  );
}

function Group({ group, onNavigate }: { group: NavGroup; onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const listId = useId();
  const chosen = useNavGroups((state) => state.open[group.label]);
  const set = useNavGroups((state) => state.set);
  const current = holds(group, pathname);
  const open = chosen ?? current;

  // Arriving in a group opens it again, even one closed by hand earlier.
  useEffect(() => {
    if (current && useNavGroups.getState().open[group.label] === false) set(group.label, undefined);
  }, [current, group.label, set]);

  // A group of one is just its link.
  if (group.items.length === 1) {
    return (
      <li>
        <NavLink
          to={group.items[0].to}
          onClick={onNavigate}
          className={({ isActive }) => clsx('flex items-center gap-2 rounded-md px-2 py-1.5', isActive ? 'bg-accent font-medium text-accent-foreground' : 'text-slate-800 hover:bg-slate-100')}
        >
          <Icon name={group.icon} />
          {group.items[0].label}
        </NavLink>
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => set(group.label, !open)}
        className={clsx('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left font-medium hover:bg-slate-100', current ? 'text-slate-900' : 'text-slate-700')}
      >
        <Icon name={group.icon} />
        <span className="flex-1">{group.label}</span>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} className="text-slate-500" />
      </button>
      <ul id={listId} hidden={!open} className="mt-0.5 space-y-0.5">
        {group.items.map((item) => (
          <li key={item.to}>
            <Item item={item} onNavigate={onNavigate} inset />
          </li>
        ))}
      </ul>
    </li>
  );
}

export function SideNav({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav aria-label="Platform" className="px-3 py-3 text-sm">
      <ul className="space-y-1">
        {NAV_GROUPS.map((group) => (
          <Group key={group.label} group={group} onNavigate={onNavigate} />
        ))}
      </ul>
    </nav>
  );
}
