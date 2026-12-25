import { useSearchParams } from 'react-router-dom';
import type { HrHistoryKind } from '@/hooks/use-hr-history';
import { useLeaveAvailable } from '@/hooks/use-leave';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { useHasHrRole, useHrCan, useNeedsRolesPage } from '../door/use-hr-can';
import { SelectField, TextField } from '../ui/fields';
import { PageHeader } from '../ui/page';
import { HistoryLines } from './HistoryLines';

const KINDS: { value: HrHistoryKind; label: string; pay?: boolean; hrRole?: boolean; leave?: boolean }[] = [
  { value: 'employee', label: 'Staff details' },
  { value: 'login', label: 'App logins' },
  { value: 'pay', label: 'Pay', pay: true },
  { value: 'run', label: 'Payroll runs', pay: true },
  { value: 'rights', label: 'HR role and salaries', hrRole: true },
  { value: 'setup', label: 'Shops, shifts, roster, holidays, attendance and settings' },
  { value: 'leave', label: 'Leave', leave: true },
];

/** Every change in HR, by kind and day. The filters are in the address, so a view can be shared. */
export function HistoryPage() {
  const [params, setParams] = useSearchParams();
  const canSeePay = hasPermission(useAuthStore((s) => s.user), 'payroll:read');
  const hasHrRole = useHasHrRole();
  const needsRolesPage = useNeedsRolesPage();
  // As on the pages of leave.
  const { changePeople } = useHrCan();
  const seesLeave = useLeaveAvailable(true).data?.available === true && changePeople;
  const kinds = KINDS.filter((kind) => (canSeePay || !kind.pay) && (hasHrRole || needsRolesPage || !kind.hrRole) && (seesLeave || !kind.leave));
  const kind = kinds.find((k) => k.value === params.get('kind'))?.value;
  const [from, to] = [params.get('from') ?? '', params.get('to') ?? ''];
  // While a year is being typed the box already reports days like 0002-01-01.
  const complete = (day: string) => (/^20\d\d-/.test(day) ? day : undefined);

  function set(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next, { replace: true });
  }

  return (
    <>
      <PageHeader crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Change history' }]} title="Change history" subtitle={`Who changed what in staff, app logins, pay, shops, shifts, roster, holidays, attendance${seesLeave ? ', leave' : ''} and settings.`} />
      <div className="flex flex-wrap items-end gap-3">
        <SelectField label="Kind of change" value={kind ?? 'all'} onChange={(value) => set('kind', value === 'all' ? '' : value)} options={[{ value: 'all', label: 'All changes' }, ...kinds]} className="w-[240px]" />
        <TextField label="From" type="date" max={to || undefined} value={from} onChange={(value) => set('from', value)} className="w-[190px]" />
        <TextField label="To" type="date" min={from || undefined} value={to} onChange={(value) => set('to', value)} className="w-[190px]" />
      </div>
      <HistoryLines filters={{ kind, from: complete(from), to: complete(to) }} showEmployee />
    </>
  );
}
