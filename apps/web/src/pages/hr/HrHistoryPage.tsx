import { useSearchParams } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { HrHistoryKind } from '@/hooks/use-hr-history';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { HistoryLines } from './HistoryLines';

const KINDS: { value: HrHistoryKind; label: string; pay?: boolean }[] = [
  { value: 'employee', label: 'Staff details' },
  { value: 'login', label: 'App logins' },
  { value: 'pay', label: 'Pay', pay: true },
  { value: 'run', label: 'Payroll runs', pay: true },
];

/** Every change in HR, by kind and day. The filters are in the address, so a view can be shared. */
export function HrHistoryPage() {
  const [params, setParams] = useSearchParams();
  const canSeePay = hasPermission(useAuthStore((s) => s.user), 'payroll:read');
  const kinds = KINDS.filter((kind) => canSeePay || !kind.pay);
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
    <AppLayout>
      <div className="workspace-page space-y-4 p-4 max-md:p-0 sm:p-6">
        <PageHeader title="Change history" description="Who changed what in staff, app logins and pay." breadcrumbs={[{ label: 'HR', href: '/hr/employees' }, { label: 'Change history' }]} />
        <div className="m-filters flex flex-wrap items-end gap-3">
          <Select value={kind ?? 'all'} onValueChange={(value) => set('kind', value === 'all' ? '' : value)}>
            <SelectTrigger className="w-44" aria-label="Kind of change"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All changes</SelectItem>
              {kinds.map((k) => <SelectItem key={k.value} value={k.value}>{k.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <div className="space-y-1">
            <Label htmlFor="history-from" className="text-xs text-muted-foreground">From</Label>
            <Input id="history-from" type="date" className="w-40" max={to || undefined} value={from} onChange={(e) => set('from', e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="history-to" className="text-xs text-muted-foreground">To</Label>
            <Input id="history-to" type="date" className="w-40" min={from || undefined} value={to} onChange={(e) => set('to', e.target.value)} />
          </div>
        </div>
        <Card>
          <CardContent className="px-0 py-1">
            <HistoryLines filters={{ kind, from: complete(from), to: complete(to) }} showEmployee />
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}

export default HrHistoryPage;
