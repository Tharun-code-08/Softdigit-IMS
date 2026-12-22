import { useId } from 'react';
import clsx from 'clsx';
import { useTheme, type ThemeChoice } from '@/lib/theme';
import type { AdminUser } from '@/lib/session';
import { usePopover } from './usePopover';

const THEMES: [ThemeChoice, string][] = [
  ['system', 'System'],
  ['light', 'Light'],
  ['dark', 'Dark'],
];

/** Who is signed in, the colour theme, and sign out. */
export function AccountMenu({ user, onSignOut }: { user: AdminUser | null; onSignOut: () => void }) {
  const { open, setOpen, root, button } = usePopover();
  const panelId = useId();
  const { choice, setChoice } = useTheme();
  const initial = (user?.name || user?.email || '?').trim().charAt(0).toUpperCase();

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label="Account and settings"
        onClick={() => setOpen((o) => !o)}
        className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 text-sm font-semibold text-white hover:bg-primary-hover"
      >
        <span aria-hidden="true">{initial}</span>
      </button>
      {open && (
        <div id={panelId} role="region" aria-label="Account" className="absolute right-0 top-full z-40 mt-2 w-64 rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-xl">
          <p className="font-medium text-slate-900">{user?.name}</p>
          <p className="truncate text-slate-500" title={user?.email}>{user?.email}</p>
          <div className="mt-3 border-t border-slate-100 pt-3">
            <p id={`${panelId}-theme`} className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-500">Theme</p>
            <div role="radiogroup" aria-labelledby={`${panelId}-theme`} className="flex rounded-md border border-slate-300 p-0.5">
              {THEMES.map(([value, label]) => (
                <label key={value} className={clsx('flex-1 cursor-pointer rounded px-2 py-1 text-center', choice === value ? 'bg-primary text-primary-foreground' : 'text-slate-700 hover:bg-slate-100')}>
                  <input type="radio" name="theme" value={value} checked={choice === value} onChange={() => setChoice(value)} className="sr-only" />
                  {label}
                </label>
              ))}
            </div>
          </div>
          <button type="button" onClick={onSignOut} className="mt-3 w-full rounded-md border border-slate-300 px-3 py-1.5 text-left hover:bg-slate-100">
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
