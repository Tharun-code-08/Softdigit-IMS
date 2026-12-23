import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { revealEmployeeNumber } from '@/hooks/use-employees';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';

/** The masked account number, with the full one on request. It is gone again when the panel closes. */
export function AccountNumber({ employeeId, masked }: { employeeId: string; masked?: string | null }) {
  const queryClient = useQueryClient();
  const [full, setFull] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function show() {
    setLoading(true);
    try {
      setFull(await revealEmployeeNumber(employeeId, 'bankAccountNumber'));
      void queryClient.invalidateQueries({ queryKey: ['hr-history'] });
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not show the account number') });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground">Bank account</p>
      <p className="mt-0.5 break-all tabular-nums">{full ?? masked ?? '—'}</p>
      {masked ? (
        <Button variant="link" size="sm" className="h-auto p-0" title="Each time is recorded" loading={loading} onClick={() => (full ? setFull(null) : void show())}>
          {full ? 'Hide' : 'Show full number'}
        </Button>
      ) : null}
    </div>
  );
}
