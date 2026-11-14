import { useState } from 'react';
import { toast } from 'sonner';
import { useRollbackEligibility, useRollbackImport, type ImportDetail } from '@/api/imports';
import { apiError } from '@/api/onboarding';
import { LoadingSkeleton } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertTriangle } from '@/components/ui/icons';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';

const ACTION_TEXT: Record<string, string> = {
  Product: 'products removed (archived if their history must be kept)',
  Supplier: 'suppliers removed (archived if referenced by history)',
  Customer: 'customers removed (archived if referenced by history)',
  StockLedger: 'opening stock entries reversed with adjustment entries',
  OpeningBalanceJournal: 'opening balance journals reversed with mirror-image journals',
};

/**
 * Rollback confirmation: shows what the reversal will do and anything blocking
 * it (records used by later transactions), and asks for a reason. Ledger
 * history is never deleted; reversals are new entries.
 */
export function RollbackDialog({ job, open, onClose }: { job: ImportDetail; open: boolean; onClose: () => void }) {
  const eligibility = useRollbackEligibility(job.id, open);
  const rollback = useRollbackImport(job.id);
  const [reason, setReason] = useState('');
  const e = eligibility.data;

  const submit = async () => {
    try {
      await rollback.mutateAsync(reason.trim());
      toast.success('Rollback started');
      onClose();
    } catch (err) {
      const api = apiError(err);
      toast.error(api.message ?? getApiErrorMessage(err, 'Could not roll back the import'));
      eligibility.refetch();
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Roll back this import?</DialogTitle>
          <DialogDescription>Everything this import created is reversed. The audit trail and ledger history are kept, and an import can only be rolled back once.</DialogDescription>
        </DialogHeader>
        {eligibility.isLoading || !e ? (
          eligibility.error ? <p className="text-sm text-destructive">{getApiErrorMessage(eligibility.error, 'Could not check the import')}</p> : <LoadingSkeleton rows={3} />
        ) : (
          <div className="space-y-3 text-sm">
            <ul className="list-disc pl-5">
              {e.plan.map((p) => (
                <li key={p.entityType}>
                  {p.count} {ACTION_TEXT[p.entityType] ?? `${p.entityType} records ${p.action === 'reverse' ? 'reversed' : 'removed'}`}
                </li>
              ))}
            </ul>
            {!e.eligible && (
              <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3">
                <p className="flex items-center gap-2 font-medium">
                  <AlertTriangle className="h-4 w-4" /> {e.reasons[0]}
                </p>
                {e.blockers.length > 0 && (
                  <ul className="mt-2 max-h-40 list-disc overflow-auto pl-5">
                    {e.blockers.map((b, i) => (
                      <li key={i}>
                        {b.reference ?? b.entityType}: {b.reason}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {e.eligible && (
              <div className="space-y-1.5">
                <Label htmlFor="rollback-reason">Reason</Label>
                <Textarea id="rollback-reason" value={reason} onChange={(ev) => setReason(ev.target.value)} maxLength={500} placeholder="For example: wrong price list imported" />
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Keep the import
          </Button>
          <Button variant="destructive" disabled={!e?.eligible || reason.trim().length < 5 || rollback.isPending} onClick={submit}>
            {rollback.isPending ? 'Starting…' : 'Roll back import'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
