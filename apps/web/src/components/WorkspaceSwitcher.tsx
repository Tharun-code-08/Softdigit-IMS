import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';
import { switchWorkspace } from '@/lib/workspaces';
import { useAuthStore } from '@/store/authStore';

/**
 * "Switch workspace" in the account menu, shown only to people in two or more companies.
 * The active one is ticked; choosing another switches this session and reloads.
 */
export function WorkspaceSwitcher() {
  const workspaces = useAuthStore((s) => s.user?.workspaces) ?? [];
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  if (workspaces.length < 2) return null;

  const choose = async (companyId: string) => {
    setBusy(companyId); setError('');
    try { await switchWorkspace(companyId, queryClient); } catch (err) {
      setBusy(null);
      setError(getApiErrorMessage(err, 'Could not switch workspace. Try again.'));
    }
  };

  return (
    <div className="border-b border-border py-2 dark:border-slate-700" role="group" aria-label="Switch workspace">
      <div className="px-4 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Switch workspace</div>
      {workspaces.map((w) => (
        <button
          key={w.companyId}
          type="button"
          disabled={w.active || busy !== null}
          aria-current={w.active ? 'true' : undefined}
          onClick={() => void choose(w.companyId)}
          className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-foreground hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <span className="flex h-4 w-4 items-center justify-center">{w.active && <Check className="h-4 w-4 text-primary" />}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate">{w.companyName}</span>
            <span className="block text-xs text-muted-foreground">{busy === w.companyId ? 'Switching…' : w.role.replace(/_/g, ' ').toLowerCase()}</span>
          </span>
        </button>
      ))}
      {error && <p role="alert" className="px-4 pt-1 text-xs text-destructive">{error}</p>}
    </div>
  );
}
