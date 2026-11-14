import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type AccountingStatus, useUpdateBooksSettings } from '@/hooks/accounting/use-accounting-status';
import { getApiErrorMessage } from '@/lib/api-error';

const formatAmount = (value: string) => Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const toInput = (value: string | null) => (value === null ? '' : String(Number(value)));
const toSetting = (value: string) => (value.trim() === '' ? null : Number(value));

/** Journal and payment entries at or above these amounts need a second person's approval; blank means never. */
export function ApprovalLimitsCard({ status, canEdit }: { status: AccountingStatus; canEdit: boolean }) {
  const [journal, setJournal] = useState(toInput(status.journalApprovalThreshold));
  const [payment, setPayment] = useState(toInput(status.paymentApprovalThreshold));
  const update = useUpdateBooksSettings();
  const invalid = [journal, payment].some((v) => v.trim() !== '' && !(Number(v) > 0));
  const changed = journal !== toInput(status.journalApprovalThreshold) || payment !== toInput(status.paymentApprovalThreshold);

  const save = () =>
    update.mutate(
      { journalApprovalThreshold: toSetting(journal), paymentApprovalThreshold: toSetting(payment) },
      {
        onSuccess: () => toast.success('Approval limits saved'),
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save the approval limits')),
      },
    );

  const describe = (value: string | null) => (value === null ? 'No approval needed' : `${formatAmount(value)} or more needs approval`);

  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-labelledby="approval-limits-heading" data-testid="approval-limits">
      <h2 id="approval-limits-heading" className="font-semibold">
        Approval limits
      </h2>
      <p className="text-sm text-muted-foreground">Entries at or above a limit wait for someone else with approval rights. Leave blank for none.</p>
      {canEdit ? (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-sm">
            <span className="text-xs font-medium text-muted-foreground">Journal entries</span>
            <Input aria-label="Journal approval limit" inputMode="decimal" className="w-40" value={journal} onChange={(e) => setJournal(e.target.value.replace(/[^0-9.]/g, ''))} />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-xs font-medium text-muted-foreground">Payment entries</span>
            <Input aria-label="Payment approval limit" inputMode="decimal" className="w-40" value={payment} onChange={(e) => setPayment(e.target.value.replace(/[^0-9.]/g, ''))} />
          </label>
          <Button size="sm" onClick={save} disabled={!changed || invalid || update.isPending}>
            {update.isPending ? 'Saving…' : 'Save'}
          </Button>
        </div>
      ) : (
        <dl className="mt-3 grid gap-1 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">Journal entries</dt>
            <dd>{describe(status.journalApprovalThreshold)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Payment entries</dt>
            <dd>{describe(status.paymentApprovalThreshold)}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}
