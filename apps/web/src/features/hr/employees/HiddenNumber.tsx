import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { revealEmployeeNumber, type HiddenNumberField } from '@/hooks/use-employees';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { Button } from '../ui/basics';

/** A masked number, with the full one on request. It is gone again when the page closes. `what`: where a card has more than one. */
export function HiddenNumber({ employeeId, field, masked, what }: { employeeId: string; field: HiddenNumberField; masked?: string | null; what?: string }) {
  const queryClient = useQueryClient();
  const [full, setFull] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const action = full ? 'Hide' : 'Show full number';

  async function show() {
    setLoading(true);
    try {
      setFull(await revealEmployeeNumber(employeeId, field));
      void queryClient.invalidateQueries({ queryKey: ['hr-history'] });
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not show the number') });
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
      <Button look="tertiary" size="small" className="-mr-3.5" title="Each time is recorded" aria-label={what && `${action}: ${what}`} busy={loading && 'Showing'} onClick={() => (full ? setFull(null) : void show())}>
        {action}
      </Button>
    </span>
  );
}
