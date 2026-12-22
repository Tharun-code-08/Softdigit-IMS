import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { buttonClass } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { planLabel } from '@/lib/enterprise-api';
import {
  couponStatus,
  couponsApi,
  describeDiscount,
  type Coupon,
  type CouponCycle,
  type CouponPlan,
  type NewCoupon,
} from '@/lib/coupons-api';
import { Select } from '@/components/ui/Select';

const inputClass = 'w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none';

type FormState = {
  code: string;
  description: string;
  discountType: 'PERCENT' | 'AMOUNT' | 'BONUS_MONTHS';
  value: string;
  maxRedemptions: string;
  plans: CouponPlan[];
  billingCycles: CouponCycle[];
  validFrom: string;
  validUntil: string;
  reason: string;
};

const EMPTY: FormState = {
  code: '',
  description: '',
  discountType: 'PERCENT',
  value: '',
  maxRedemptions: '',
  plans: [],
  billingCycles: [],
  validFrom: '',
  validUntil: '',
  reason: '',
};

/** A date input's value (local day) as the start or end of that day in ISO form. */
function dayToIso(day: string, end: boolean): string | undefined {
  if (!day) return undefined;
  const [y, m, d] = day.split('-').map(Number);
  const date = end ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d, 0, 0, 0, 0);
  return date.toISOString();
}

function toBody(f: FormState): NewCoupon {
  const value = Number(f.value);
  return {
    code: f.code.trim().toUpperCase(),
    ...(f.description.trim() ? { description: f.description.trim() } : {}),
    discountType: f.discountType,
    ...(f.discountType === 'PERCENT'
      ? { percentOff: Math.round(value) }
      : f.discountType === 'BONUS_MONTHS'
        ? { bonusMonths: Math.round(value) }
        : { amountOffPaise: Math.round(value * 100) }),
    ...(f.maxRedemptions ? { maxRedemptions: Number(f.maxRedemptions) } : {}),
    plans: f.plans,
    billingCycles: f.billingCycles,
    ...(f.validFrom ? { validFrom: dayToIso(f.validFrom, false) } : {}),
    ...(f.validUntil ? { validUntil: dayToIso(f.validUntil, true) } : {}),
  };
}

function toggle<T>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

function formatDay(iso: string | null): string {
  return iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
}

function validity(c: Coupon): string {
  if (!c.validFrom && !c.validUntil) return 'No end date';
  if (c.validFrom && c.validUntil) return `${formatDay(c.validFrom)} – ${formatDay(c.validUntil)}`;
  return c.validUntil ? `Until ${formatDay(c.validUntil)}` : `From ${formatDay(c.validFrom)}`;
}

function appliesTo(c: Coupon): string {
  const plans = c.plans.length ? c.plans.map(planLabel).join(', ') : `${planLabel('pro')}, ${planLabel('plus')}`;
  const cycles = c.billingCycles.length ? c.billingCycles.join(', ') : 'monthly, yearly';
  return `${plans} · ${cycles}`;
}

/** Turn a coupon off or back on, with the reason the audit trail keeps. */
function ToggleCouponDialog({ coupon, onClose }: { coupon: Coupon; onClose: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const queryClient = useQueryClient();
  const toast = useToast();
  const turningOff = coupon.active;
  const save = useMutation({
    mutationFn: (reason: string) => couponsApi.update(coupon.id, { active: !coupon.active, reason, requestId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['coupons'] });
      toast.show(turningOff ? `Coupon ${coupon.code} turned off` : `Coupon ${coupon.code} turned on`, 'success');
      onClose();
    },
  });
  return (
    <ConfirmDialog
      title={turningOff ? `Turn off ${coupon.code}?` : `Turn on ${coupon.code}?`}
      confirmLabel={turningOff ? 'Turn off' : 'Turn on'}
      tone={turningOff ? 'danger' : 'default'}
      reason={{ required: true, maxLength: 500, label: 'Reason', placeholder: 'Why, and any ticket reference' }}
      busy={save.isPending}
      error={save.error ? errorMessage(save.error) : null}
      onConfirm={(reason) => save.mutate(reason)}
      onCancel={onClose}
    >
      <p>
        {turningOff
          ? 'Customers can no longer use this code. Orders already paid with it are not affected.'
          : 'Customers can use this code again, within its dates and number of workspaces.'}
      </p>
    </ConfirmDialog>
  );
}

export function CouponsPage() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState>(EMPTY);
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [toggling, setToggling] = useState<Coupon | null>(null);
  // One request id per filled-in form: a repeat send (double click, retry) creates the coupon once.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());

  const query = useQuery({ queryKey: ['coupons'], queryFn: couponsApi.list });

  const create = useMutation({
    mutationFn: couponsApi.create,
    onSuccess: (coupon) => {
      setCreated(coupon.code);
      setForm(EMPTY);
      setRequestId(crypto.randomUUID());
      void queryClient.invalidateQueries({ queryKey: ['coupons'] });
    },
    onError: (error) => setFormError(errorMessage(error)),
  });

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    // A different coupon is a different change.
    if (key !== 'reason') setRequestId(crypto.randomUUID());
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setCreated(null);
    if (!/^[A-Za-z0-9_-]{3,32}$/.test(form.code.trim())) {
      setFormError('Code must be 3–32 letters, numbers, - or _.');
      return;
    }
    const value = Number(form.value);
    if (form.discountType === 'PERCENT' && !(Number.isInteger(value) && value >= 1 && value <= 100)) {
      setFormError('Percent off must be a whole number from 1 to 100.');
      return;
    }
    if (form.discountType === 'BONUS_MONTHS' && !(Number.isInteger(value) && value >= 1 && value <= 24)) {
      setFormError('Free months must be a whole number from 1 to 24.');
      return;
    }
    if (form.discountType === 'AMOUNT' && !(value > 0)) {
      setFormError('Amount off must be more than ₹0.');
      return;
    }
    if (form.maxRedemptions && !(Number.isInteger(Number(form.maxRedemptions)) && Number(form.maxRedemptions) >= 1)) {
      setFormError('Number of workspaces must be a whole number, 1 or more.');
      return;
    }
    if (form.validFrom && form.validUntil && form.validUntil < form.validFrom) {
      setFormError('The end date must be on or after the start date.');
      return;
    }
    if (form.reason.trim().length < 3) {
      setFormError('Give a reason (at least 3 characters); it is kept on the audit trail.');
      return;
    }
    create.mutate({ ...toBody(form), reason: form.reason.trim(), requestId });
  };

  return (
    <section className="space-y-6">
      <PageHeader
        title="Coupons"
        description="Discount codes customers enter when they buy a paid plan (Starter (Pro) or Growth (Plus)), at sign-up or when upgrading. Each workspace can use a code once, and a coupon never brings the price below ₹1. A free-months code keeps the price and adds months to the first period."
      />

      <form onSubmit={submit} aria-label="Create coupon" className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <h2 className="font-semibold">Create a coupon</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="space-y-1 text-sm">
            <span className="font-medium">Coupon code</span>
            <input
              className={`${inputClass} uppercase`}
              value={form.code}
              onChange={(e) => set('code', e.target.value)}
              placeholder="LAUNCH50"
              maxLength={32}
              required
            />
          </label>
          <fieldset className="space-y-1 text-sm">
            <legend className="font-medium">Discount</legend>
            <div className="flex gap-2">
              <Select
                aria-label="Discount type"
                className="rounded-md border border-slate-300 px-2 py-2 text-sm"
                value={form.discountType}
                onChange={(e) => set('discountType', e.target.value as FormState['discountType'])}
              >
                <option value="PERCENT">% off</option>
                <option value="AMOUNT">₹ off</option>
                <option value="BONUS_MONTHS">Free months</option>
              </Select>
              <input
                aria-label={form.discountType === 'PERCENT' ? 'Percent off' : form.discountType === 'BONUS_MONTHS' ? 'Free months' : 'Amount off in rupees'}
                className={inputClass}
                type="number"
                min={form.discountType === 'AMOUNT' ? 0.01 : 1}
                max={form.discountType === 'PERCENT' ? 100 : form.discountType === 'BONUS_MONTHS' ? 24 : undefined}
                step={form.discountType === 'AMOUNT' ? 0.01 : 1}
                value={form.value}
                onChange={(e) => set('value', e.target.value)}
                placeholder={form.discountType === 'PERCENT' ? '20' : form.discountType === 'BONUS_MONTHS' ? '2' : '100'}
                required
              />
            </div>
          </fieldset>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Number of workspaces</span>
            <input
              className={inputClass}
              type="number"
              min={1}
              step={1}
              value={form.maxRedemptions}
              onChange={(e) => set('maxRedemptions', e.target.value)}
              placeholder="No limit"
            />
            <span className="block text-xs text-slate-500">How many workspaces can use it. Leave empty for no limit.</span>
          </label>
          <fieldset className="space-y-1 text-sm">
            <legend className="font-medium">Plans</legend>
            <div className="flex gap-4 pt-1">
              {(['pro', 'plus'] as const).map((p) => (
                <label key={p} className="inline-flex items-center gap-2">
                  <input type="checkbox" checked={form.plans.includes(p)} onChange={() => set('plans', toggle(form.plans, p))} />
                  {planLabel(p)}
                </label>
              ))}
            </div>
            <span className="block text-xs text-slate-500">None ticked = both plans.</span>
          </fieldset>
          <fieldset className="space-y-1 text-sm">
            <legend className="font-medium">Billing</legend>
            <div className="flex gap-4 pt-1">
              {(['monthly', 'yearly'] as const).map((c) => (
                <label key={c} className="inline-flex items-center gap-2 capitalize">
                  <input
                    type="checkbox"
                    checked={form.billingCycles.includes(c)}
                    onChange={() => set('billingCycles', toggle(form.billingCycles, c))}
                  />
                  {c}
                </label>
              ))}
            </div>
            <span className="block text-xs text-slate-500">None ticked = monthly and yearly.</span>
          </fieldset>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <label className="space-y-1">
              <span className="font-medium">Starts</span>
              <input className={inputClass} type="date" value={form.validFrom} onChange={(e) => set('validFrom', e.target.value)} />
            </label>
            <label className="space-y-1">
              <span className="font-medium">Ends</span>
              <input className={inputClass} type="date" value={form.validUntil} onChange={(e) => set('validUntil', e.target.value)} />
            </label>
          </div>
          <label className="space-y-1 text-sm sm:col-span-2 lg:col-span-3">
            <span className="font-medium">Reason</span>
            <input
              className={inputClass}
              value={form.reason}
              onChange={(e) => set('reason', e.target.value)}
              placeholder="Why, and any ticket reference (kept on the audit trail)"
              maxLength={500}
            />
          </label>
          <label className="space-y-1 text-sm sm:col-span-2 lg:col-span-3">
            <span className="font-medium">Note for the team (optional)</span>
            <input
              className={inputClass}
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              placeholder="Diwali offer for new shops"
              maxLength={200}
            />
          </label>
        </div>
        {formError && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
            {formError}
          </p>
        )}
        {created && (
          <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
            Coupon {created} created.
          </p>
        )}
        <button type="submit" disabled={create.isPending} className={buttonClass('primary')}>
          {create.isPending ? 'Creating…' : 'Create coupon'}
        </button>
      </form>

      {query.isError ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {errorMessage(query.error)}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Discount</th>
                <th className="px-4 py-3">Workspaces used</th>
                <th className="px-4 py-3">Applies to</th>
                <th className="px-4 py-3">Valid</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {query.isPending && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Loading coupons…
                  </td>
                </tr>
              )}
              {query.data?.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No coupons yet.
                  </td>
                </tr>
              )}
              {query.data?.map((c) => {
                const status = couponStatus(c);
                return (
                  <tr key={c.id}>
                    <td className="px-4 py-3">
                      <div className="font-mono font-medium">{c.code}</div>
                      {c.description && <div className="text-xs text-slate-500">{c.description}</div>}
                    </td>
                    <td className="px-4 py-3">{describeDiscount(c)}</td>
                    <td className="px-4 py-3">
                      {c.redemptions} / {c.maxRedemptions ?? '∞'}
                    </td>
                    <td className="px-4 py-3">{appliesTo(c)}</td>
                    <td className="px-4 py-3">{validity(c)}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={status.label} tone={status.tone} label={status.label} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" onClick={() => setToggling(c)} className={buttonClass('secondary', 'sm')}>
                        {c.active ? 'Turn off' : 'Turn on'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {toggling && <ToggleCouponDialog coupon={toggling} onClose={() => setToggling(null)} />}
    </section>
  );
}
