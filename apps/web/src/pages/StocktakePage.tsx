import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { QueryState } from '@/components/shared/query-state';
import { CountStatusBadge } from '@/components/stocktake/CountBadges';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useCountSettings, useSaveCountSettings, useStocktakeList, type CountThresholds } from '@/hooks/use-stocktakes';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasAnyPermission } from '@/lib/permissions';
import { countName, TYPE_LABEL } from '@/lib/stocktake';
import { useAuthStore } from '@/store/authStore';

/** Every stock count of the shop you are working in. */
export function StocktakePage() {
  const user = useAuthStore((s) => s.user);
  const list = useStocktakeList(user?.shopId ?? '');
  const [settings, setSettings] = useState(false);
  const canCount = hasAnyPermission(user, 'shop:write', 'stock_count:write');
  const canSet = String(user?.role) === 'OWNER' || String(user?.role) === 'ADMIN';

  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader title="Stock counts" description="Count stock, have it approved, and only the difference is posted.">
          {canSet ? <Button variant="outline" onClick={() => setSettings(true)}>Difference limits</Button> : null}
          {canCount ? (
            <Button asChild>
              <Link to="/stocktakes/new">New count</Link>
            </Button>
          ) : null}
        </PageHeader>
        <QueryState query={list} what="stock counts" emptyTitle="No stock counts yet" emptyDescription="Start one to check what is on the shelf against the system.">
          {(counts) => (
            <ul className="space-y-2 max-md:space-y-2.5">
              {counts.map((count) => (
                <li key={count.id}>
                  <Link to={`/stocktakes/${count.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3 max-md:rounded-2xl max-md:p-3.5 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="min-w-0">
                      <span className="block break-words text-sm font-semibold">{countName(count)}</span>
                      <span className="block text-xs text-muted-foreground">
                        {count.sessionNumber} · {TYPE_LABEL[count.countType] ?? count.countType} · {new Date(count.scheduledDate ?? count.createdAt).toLocaleDateString()}
                      </span>
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="text-xs tabular-nums text-muted-foreground">{count.countedCount}/{count.lineCount} counted</span>
                      <CountStatusBadge status={count.status} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </QueryState>
      </div>
      {settings ? <LimitsDialog onClose={() => setSettings(false)} /> : null}
    </AppLayout>
  );
}

function LimitsDialog({ onClose }: { onClose: () => void }) {
  const current = useCountSettings();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Large difference limits</DialogTitle>
          <DialogDescription>A line is flagged Large when it is off by at least this many units and this percent, or by at least this value at cost.</DialogDescription>
        </DialogHeader>
        {current.data ? <LimitsForm values={current.data} onDone={onClose} /> : <p className="text-sm text-muted-foreground">{current.isError ? getApiErrorMessage(current.error, 'Could not load the limits') : 'Loading…'}</p>}
      </DialogContent>
    </Dialog>
  );
}

const LIMITS: { key: keyof CountThresholds; label: string }[] = [
  { key: 'largeUnits', label: 'Units' },
  { key: 'largePercent', label: 'Percent' },
  { key: 'largeValue', label: 'Value at cost' },
];

function LimitsForm({ values, onDone }: { values: CountThresholds; onDone: () => void }) {
  const save = useSaveCountSettings();
  const [form, setForm] = useState<Record<keyof CountThresholds, string>>({ largeUnits: String(values.largeUnits), largePercent: String(values.largePercent), largeValue: String(values.largeValue) });
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(
          { largeUnits: Number(form.largeUnits), largePercent: Number(form.largePercent), largeValue: Number(form.largeValue) },
          {
            onSuccess: () => {
              toast.success('Limits saved');
              onDone();
            },
            onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save the limits')),
          },
        );
      }}
    >
      {LIMITS.map(({ key, label }) => (
        <div key={key} className="space-y-1">
          <Label htmlFor={key}>{label}</Label>
          <Input id={key} type="number" min="0" step="any" required value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
        </div>
      ))}
      <Button type="submit" className="w-full" disabled={save.isPending}>Save</Button>
    </form>
  );
}
