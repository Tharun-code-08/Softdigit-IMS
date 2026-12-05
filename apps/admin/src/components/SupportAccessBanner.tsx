import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { EndSupportDialog } from '@/components/SupportAccessDialogs';
import { supportAccessApi, when } from '@/lib/users-api';

/**
 * Shown on every page while the signed-in admin has support access open to a workspace: which one, until when, and an
 * obvious way to end it. Privileged access is never invisible.
 */
export function SupportAccessBanner() {
  const [ending, setEnding] = useState<string | null>(null);
  const open = useQuery({
    queryKey: ['support-sessions', 'mine-active'],
    queryFn: () => supportAccessApi.list({ status: 'active', mine: true, take: 10 }),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const sessions = open.data?.items ?? [];
  if (sessions.length === 0) return null;
  return (
    <div role="region" aria-label="Support access active" className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-950 sm:px-6">
      {sessions.map((s) => (
        <div key={s.id} className="flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Support access active:</strong> {s.companyName}, read only, until {when(s.expiresAt)}.{' '}
            <Link to={`/support-access/${s.id}`} className="underline">
              Details
            </Link>
          </span>
          <button type="button" onClick={() => setEnding(s.id)} className="rounded-md bg-amber-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-amber-950">
            End now
          </button>
          {ending === s.id && <EndSupportDialog session={s} onClose={() => setEnding(null)} />}
        </div>
      ))}
    </div>
  );
}
