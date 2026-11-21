import { useNavigate } from 'react-router-dom';
import { BadgeCheck } from '@/components/ui/icons';
import { usePendingApprovalCount } from '@/hooks/use-approvals';
import { useMeConfig } from '@/hooks/use-me-config';

/**
 * Approvals belong to no single app (apps plan S3): a header button with the number
 * waiting, on every page, for users who can use the approvals module.
 */
export function ApprovalsInboxButton() {
  const navigate = useNavigate();
  const config = useMeConfig();
  const usable = Boolean(config?.modules.approvals?.usable);
  const { data: pending = 0 } = usePendingApprovalCount(usable);
  if (!usable) return null;
  const label = pending > 0 ? `Approvals, ${pending} waiting` : 'Approvals';
  return (
    <button
      type="button"
      onClick={() => navigate('/approvals')}
      className="relative rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground dark:text-muted-foreground dark:hover:bg-slate-800 dark:hover:text-slate-100"
      aria-label={label}
      title={label}
    >
      <BadgeCheck className="h-5 w-5" aria-hidden="true" />
      {pending > 0 && (
        <span aria-hidden="true" className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-amber-700 px-1 text-[11px] font-semibold leading-none text-white">
          {pending > 99 ? '99+' : pending}
        </span>
      )}
    </button>
  );
}
