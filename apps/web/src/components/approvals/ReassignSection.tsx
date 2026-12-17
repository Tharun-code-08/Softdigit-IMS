import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useApprovalAssignees, useReassignApproval, type ApprovalRequest } from '@/hooks/use-approvals';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { fieldSize, fieldSurface } from '@/lib/field-styles';

/** Hands a pending request to another approver, who then finds it under Waiting for me. */
export function ReassignSection({ approval, onDone }: { approval: ApprovalRequest; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const [why, setWhy] = useState('');
  const people = useApprovalAssignees(open ? approval.id : null);
  const reassign = useReassignApproval();

  if (!open) {
    return (
      <Button variant="ghost" size="sm" className="self-start" onClick={() => setOpen(true)}>
        Reassign to someone else
      </Button>
    );
  }
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <select className={cn(fieldSurface, fieldSize, 'w-full')} aria-label="New approver" value={to} onChange={(e) => setTo(e.target.value)}>
        <option value="">{people.isLoading ? 'Loading…' : 'Choose the new approver'}</option>
        {(people.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      {people.isError ? <p role="alert" className="text-xs text-destructive">{getApiErrorMessage(people.error, 'Could not load people')}</p> : null}
      {people.isSuccess && !people.data.length ? <p className="text-xs text-muted-foreground">No one else can approve this.</p> : null}
      <Input aria-label="Why it is reassigned" placeholder="Why? (optional)" value={why} onChange={(e) => setWhy(e.target.value)} />
      <Button
        size="sm"
        disabled={!to || reassign.isPending}
        onClick={() =>
          reassign.mutate(
            { id: approval.id, assignedTo: to, reason: why.trim() || undefined },
            {
              onSuccess: () => {
                toast.success('Reassigned');
                onDone();
              },
              onError: (error) => toast.error(getApiErrorMessage(error, 'Could not reassign')),
            },
          )
        }
      >
        Reassign
      </Button>
    </div>
  );
}
