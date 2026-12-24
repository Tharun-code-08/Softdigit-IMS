import { useState } from 'react';
import { AlertTriangle, X } from '@/components/ui/icons';
import { formatRegionalDateTime } from '@/lib/format-money';
import { worksOnlyForHr } from '@/lib/roles';
import { useServiceNotices, type ServiceNotices } from '@/lib/service-notices';
import { useAuthStore } from '@/store/authStore';

const STATUS_TEXT: Record<ServiceNotices['incidents'][number]['status'], string> = {
  INVESTIGATING: 'We are looking into a problem',
  IDENTIFIED: 'We have found the cause and are fixing it',
  MONITORING: 'A fix is in place and we are watching it',
  RESOLVED: 'Resolved',
};

const DISMISS_KEY = 'service-notices:dismissed';

function dismissedSet(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(DISMISS_KEY) ?? '[]');
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(-50) : []);
  } catch {
    return new Set();
  }
}

function remember(keys: Set<string>) {
  try { localStorage.setItem(DISMISS_KEY, JSON.stringify([...keys].slice(-50))); } catch { /* storage blocked: shows again next time */ }
}

/**
 * Service notices from SoftDigit: the latest published update of an incident affecting this workspace, and planned
 * maintenance. Each update can be dismissed; a newer update, or maintenance starting, shows again.
 */
export function ServiceNoticeBanner() {
  const user = useAuthStore((s) => s.user);
  const done = (user?.onboardingStage ?? 'DONE') === 'DONE';
  const { data } = useServiceNotices(Boolean(user) && done && !worksOnlyForHr(user));
  const [dismissed, setDismissed] = useState<Set<string>>(() => dismissedSet());
  if (!data) return null;

  const items = [
    ...data.incidents.map((i) => ({ key: `i:${i.id}:${i.updatedAt}`, tone: i.status === 'RESOLVED' ? 'ok' : 'warn', heading: STATUS_TEXT[i.status], text: i.message, meta: `Updated ${formatRegionalDateTime(i.updatedAt)}` })),
    ...data.maintenance.map((m) => ({
      key: `m:${m.id}:${m.inProgress ? 'now' : 'soon'}`,
      tone: m.inProgress ? 'warn' : 'info',
      heading: m.inProgress ? `Maintenance under way: ${m.title}` : `Planned maintenance: ${m.title}`,
      text: m.message,
      meta: `${formatRegionalDateTime(m.startsAt)} to ${formatRegionalDateTime(m.endsAt)}`,
    })),
  ].filter((n) => !dismissed.has(n.key));
  if (!items.length) return null;

  const close = (key: string) => {
    const next = new Set(dismissed).add(key);
    remember(next);
    setDismissed(next);
  };
  return (
    <div className="mb-3 space-y-2" aria-label="Service notices">
      {items.map((n) => (
        <div key={n.key} role="status" className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 text-sm ${n.tone === 'warn' ? 'border-amber-400/70 bg-amber-50 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100' : 'border-border bg-card'}`}>
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="flex-1">
            <p><strong>{n.heading}.</strong> <span className="whitespace-pre-wrap">{n.text}</span></p>
            <p className="text-xs opacity-80">{n.meta}</p>
          </div>
          <button type="button" aria-label="Dismiss" className="-my-1 -mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-muted" onClick={() => close(n.key)}>
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
