import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { revealEmployeeNumber } from '@/hooks/use-employees';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { Button } from '../ui/basics';

/** The masked account number, with the full one on request. It is gone again when the page closes. */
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
      // The pay may have been hidden meanwhile, which the record says.
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
    } finally {
      setLoading(false);
    }
  }

  if (!masked) return <>None</>;
  return (
    <span className="flex flex-col items-end gap-1">
      <span className="break-all tabular-nums">{full ?? masked}</span>
      <Button look="tertiary" size="small" className="-mr-3.5" title="Each time is recorded" busy={loading && 'Showing'} onClick={() => (full ? setFull(null) : void show())}>
        {full ? 'Hide' : 'Show full number'}
      </Button>
    </span>
  );
}
