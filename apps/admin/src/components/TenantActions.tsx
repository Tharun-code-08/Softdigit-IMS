import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { buttonClass } from '@/components/ui/button';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { planLabel } from '@/lib/enterprise-api';
import { day, endOfDayIst, istDay, lifecycleApi, type BillingCycle, type LifecycleAction, type LifecycleParams, type LifecyclePreview, type LifecycleSnapshot, type PaidPlan } from '@/lib/lifecycle-api';
import type { TenantDetail } from '@/lib/platform-api';
import { Select } from '@/components/ui/Select';

type Tenant = Pick<TenantDetail, 'id' | 'companyCode' | 'companyName' | 'subscriptionPlan' | 'billingCycle' | 'subscriptionEndsAt' | 'complimentary'> & { suspendedAt?: string | null };

const TITLES: Record<LifecycleAction, string> = {
  suspend: 'Suspend tenant',
  reactivate: 'Reactivate tenant',
  plan: 'Change plan',
  trial_extend: 'Extend trial',
};

const FIELD_LABELS: Record<keyof LifecycleSnapshot, string> = {
  subscriptionPlan: 'Plan',
  billingCycle: 'Billing cycle',
  subscriptionStatus: 'Subscription',
  trialEndsAt: 'Trial ends',
  subscriptionEndsAt: 'Paid until',
  complimentary: 'Complimentary',
  suspendedAt: 'Suspended',
};

function show(key: keyof LifecycleSnapshot, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (key === 'trialEndsAt' || key === 'subscriptionEndsAt' || key === 'suspendedAt') return day(String(value));
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return String(value).toLowerCase();
}

/** Before and after, only for the fields the action changes. */
function ChangeTable({ change }: { change: NonNullable<LifecyclePreview['change']> }) {
  const keys = (Object.keys(FIELD_LABELS) as (keyof LifecycleSnapshot)[]).filter((k) => k in change.after && show(k, change.before[k]) !== show(k, change.after[k]));
  if (keys.length === 0) return null;
  return (
    <table className="w-full text-left text-sm">
      <caption className="sr-only">What changes</caption>
      <thead className="text-xs text-slate-500">
        <tr>
          <th scope="col" className="py-1 font-medium">Field</th>
          <th scope="col" className="py-1 font-medium">Now</th>
          <th scope="col" className="py-1 font-medium">After</th>
        </tr>
      </thead>
      <tbody>
        {keys.map((k) => (
          <tr key={k} className="border-t border-slate-100">
            <th scope="row" className="py-1 pr-2 font-normal text-slate-600">{FIELD_LABELS[k]}</th>
            <td className="py-1 pr-2">{show(k, change.before[k])}</td>
            <td className="py-1 font-medium text-slate-900">{show(k, change.after[k])}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const plusDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/**
 * One lifecycle action: loads the impact preview first (the server's own rules, so a blocked action says why before
 * anything is sent), asks for a reason, and sends once. The request id is fixed for the life of the dialog, so a retry
 * after a network error cannot apply the action twice.
 */
export function LifecycleDialog({ tenant, action, onClose }: { tenant: Tenant; action: LifecycleAction; onClose: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID());
  // A complimentary tenant's end date is the admin's to set, so the dialog starts from what the tenant has now.
  const comp = Boolean(tenant.complimentary);
  const currentEnd = comp && tenant.subscriptionEndsAt ? istDay(tenant.subscriptionEndsAt) : '';
  const [plan, setPlan] = useState<PaidPlan>(() => {
    if (comp && (tenant.subscriptionPlan === 'PRO' || tenant.subscriptionPlan === 'PLUS')) return tenant.subscriptionPlan;
    return tenant.subscriptionPlan === 'PLUS' ? 'PRO' : 'PLUS';
  });
  const [cycle, setCycle] = useState<BillingCycle>((comp && tenant.billingCycle) || 'MONTHLY');
  const [compUntil, setCompUntil] = useState(() => (currentEnd >= plusDays(1) ? currentEnd : plusDays(30)));
  const dateChanged = action === 'plan' && comp && compUntil !== '' && compUntil !== currentEnd;
  const [days, setDays] = useState(14);
  const toast = useToast();
  const queryClient = useQueryClient();
  const ids = useId();

  const preview = useQuery({
    queryKey: ['tenant', tenant.id, 'lifecycle-preview', action, plan, cycle, compUntil, days, dateChanged],
    queryFn: () => {
      const planParams = { plan, billingCycle: cycle, ...(dateChanged ? { complimentaryUntil: endOfDayIst(compUntil) } : {}) };
      const params: LifecycleParams = action === 'plan' ? planParams : action === 'trial_extend' ? { days } : {};
      return lifecycleApi.preview(tenant.id, action, params);
    },
    staleTime: 0,
  });
  // A trial or lapsed tenant can only be moved to a paid plan as complimentary, with an end date.
  const needsComp = action === 'plan' && preview.data?.blocked?.code === 'COMP_REQUIRED';
  const compPreview = useQuery({
    queryKey: ['tenant', tenant.id, 'lifecycle-preview', 'plan-comp', plan, cycle, compUntil],
    queryFn: () => lifecycleApi.preview(tenant.id, 'plan', { plan, billingCycle: cycle, complimentaryUntil: endOfDayIst(compUntil) }),
    enabled: needsComp,
    staleTime: 0,
  });
  const effective = needsComp ? compPreview : preview;

  const mutation = useMutation({
    mutationFn: (reason: string) => {
      if (action === 'suspend') return lifecycleApi.suspend(tenant.id, { reason, requestId, confirmCode: tenant.companyCode });
      if (action === 'reactivate') return lifecycleApi.reactivate(tenant.id, { reason, requestId });
      if (action === 'trial_extend') return lifecycleApi.extendTrial(tenant.id, { reason, requestId, days });
      return lifecycleApi.changePlan(tenant.id, {
        reason,
        requestId,
        plan,
        billingCycle: cycle,
        ...(needsComp || dateChanged ? { complimentaryUntil: endOfDayIst(compUntil) } : {}),
      });
    },
    onSuccess: async (result) => {
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['tenant', tenant.id] }), queryClient.invalidateQueries({ queryKey: ['tenants'] })]);
      const done: Record<LifecycleAction, string> = {
        suspend: `${tenant.companyName} is suspended.${result.sessionsEnded ? ` ${result.sessionsEnded} open session${result.sessionsEnded === 1 ? '' : 's'} ended.` : ''}`,
        reactivate: `${tenant.companyName} is active again.`,
        plan:
          dateChanged && plan === tenant.subscriptionPlan
            ? `${tenant.companyName} has ${planLabel(plan)} free until ${day(endOfDayIst(compUntil))}.`
            : `${tenant.companyName} is now on ${planLabel(plan)} (${cycle.toLowerCase()}).`,
        trial_extend: `Trial extended by ${days} day${days === 1 ? '' : 's'}.`,
      };
      toast.show(done[action], 'success');
      onClose();
    },
  });

  const data = effective.data;
  const blocked = data?.blocked;
  const loading = effective.isPending || effective.isFetching;

  return (
    <ConfirmDialog
      title={TITLES[action]}
      confirmLabel={TITLES[action]}
      tone={action === 'suspend' ? 'danger' : 'default'}
      requireText={action === 'suspend' ? tenant.companyCode : undefined}
      reason={{ required: true, maxLength: 500, label: 'Reason', placeholder: 'Why, and any ticket or email reference' }}
      busy={mutation.isPending}
      disabled={loading || Boolean(blocked) || effective.isError}
      error={mutation.error ? errorMessage(mutation.error) : null}
      onConfirm={(reason) => mutation.mutate(reason)}
      onCancel={onClose}
    >
      <div className="space-y-3">
        {action === 'suspend' && (
          <p>
            No one can sign in to <strong>{tenant.companyName}</strong>, and its open sessions, access tokens and API keys stop working at once. Billing is not
            changed. Read-only support sessions still work.
          </p>
        )}
        {action === 'reactivate' && <p>Members can sign in again. Billing is not changed.</p>}
        {action === 'plan' && (
          <div className="flex flex-wrap gap-3">
            <label className="text-sm">
              <span className="block text-xs font-medium text-slate-600">Plan</span>
              <Select value={plan} onChange={(e) => setPlan(e.target.value as PaidPlan)} className="mt-1 rounded-md border border-slate-300 bg-white px-2 py-1.5">
                <option value="PRO">{planLabel('PRO')}</option>
                <option value="PLUS">{planLabel('PLUS')}</option>
              </Select>
            </label>
            <label className="text-sm">
              <span className="block text-xs font-medium text-slate-600">Billing cycle</span>
              <Select value={cycle} onChange={(e) => setCycle(e.target.value as BillingCycle)} className="mt-1 rounded-md border border-slate-300 bg-white px-2 py-1.5">
                <option value="MONTHLY">Monthly</option>
                <option value="YEARLY">Yearly</option>
              </Select>
            </label>
            {(needsComp || comp) && (
              <label className="text-sm">
                <span className="block text-xs font-medium text-slate-600">Complimentary until</span>
                <input type="date" value={compUntil} min={plusDays(1)} max={plusDays(366)} onChange={(e) => setCompUntil(e.target.value)} className="mt-1 rounded-md border border-slate-300 bg-white px-2 py-1" />
              </label>
            )}
          </div>
        )}
        {action === 'plan' && (
          <p className="text-xs text-slate-500">
            {comp ? 'The plan is free until the date above.' : 'The plan changes now and the dates stay.'} No invoice is issued, because no money moves.
            {needsComp && ' This trial or lapsed tenant gets the plan free until the date above, and is not counted as revenue.'}
          </p>
        )}
        {action === 'trial_extend' && (
          <label className="text-sm">
            <span className="block text-xs font-medium text-slate-600">Days to add (1 to 90)</span>
            <input
              type="number"
              min={1}
              max={90}
              value={days}
              onChange={(e) => setDays(Math.max(1, Math.min(90, Number(e.target.value) || 1)))}
              className="mt-1 w-24 rounded-md border border-slate-300 bg-white px-2 py-1"
            />
          </label>
        )}

        <section aria-labelledby={`${ids}-impact`} aria-busy={loading} className="rounded-md border border-slate-200 bg-slate-50 p-3">
          <h3 id={`${ids}-impact`} className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Impact
          </h3>
          {effective.isError ? (
            <p role="alert" className="mt-1 text-red-700">The preview could not be loaded: {errorMessage(effective.error)}</p>
          ) : !data ? (
            <p className="mt-1 text-slate-500">Checking what this changes…</p>
          ) : (
            <div className="mt-1 space-y-2">
              {blocked && !needsComp && (comp && blocked.code === 'PLAN_UNCHANGED' ? (
                <p className="text-slate-600">Change the plan, cycle or date to continue.</p>
              ) : (
                <p role="alert" className="font-medium text-red-700">
                  {blocked.message}
                </p>
              ))}
              {data.change && <ChangeTable change={data.change} />}
              <p className="text-slate-600">
                {data.impact.members} active member{data.impact.members === 1 ? '' : 's'}
                {action === 'suspend' && `, ${data.impact.activeSessions} open session${data.impact.activeSessions === 1 ? '' : 's'} that will end`}.
              </p>
              {data.impact.exceeded.length > 0 && (
                <div role="note" className="rounded border border-amber-200 bg-amber-50 p-2 text-amber-900">
                  Over the {planLabel(plan)} limits:{' '}
                  {data.impact.exceeded.map((e) => `${e.limit} ${e.current} of ${e.max}`).join(', ')}. Existing data is kept. Today only bulk product import enforces plan limits, so this is a warning, not a block.
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </ConfirmDialog>
  );
}

/** The tenant's Actions menu: suspend or reactivate, change plan, extend trial (trials only). */
export function TenantActions({ tenant }: { tenant: Tenant }) {
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<LifecycleAction | null>(null);
  const menuId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onClick = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node) && !buttonRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [open]);

  const items: { action: LifecycleAction; label: string; danger?: boolean }[] = [
    tenant.suspendedAt ? { action: 'reactivate', label: 'Reactivate…' } : { action: 'suspend', label: 'Suspend…', danger: true },
    { action: 'plan', label: 'Change plan…' },
    ...(tenant.subscriptionPlan === 'TRIAL' ? [{ action: 'trial_extend' as const, label: 'Extend trial…' }] : []),
  ];

  return (
    <div className="relative">
      <button ref={buttonRef} type="button" aria-haspopup="true" aria-expanded={open} aria-controls={menuId} onClick={() => setOpen((v) => !v)} className={buttonClass('secondary', 'sm')}>
        Actions <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div ref={menuRef} id={menuId} role="group" aria-label="Tenant actions" className="absolute right-0 z-20 mt-1 w-48 rounded-md border border-slate-200 bg-white py-1 shadow-lg">
          {items.map((item) => (
            <button
              key={item.action}
              type="button"
              onClick={() => {
                setOpen(false);
                setAction(item.action);
              }}
              className={`block w-full px-3 py-1.5 text-left text-sm hover:bg-slate-100 focus:bg-slate-100 focus:outline-none ${item.danger ? 'text-red-700' : 'text-slate-800'}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
      {action && (
        <LifecycleDialog
          tenant={tenant}
          action={action}
          onClose={() => {
            setAction(null);
            buttonRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}
