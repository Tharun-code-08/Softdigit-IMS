import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { revealEmployeeNumber, type HiddenNumberField } from '@/hooks/use-employees';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { Button } from '../ui/basics';

type HiddenNumberProps = {
  employeeId: string;
  field: HiddenNumberField;
  masked?: string | null;
  /** Where a card has more than one. */
  what?: string;
  /** Whether the number of the record is the one that is masked here, where that is not certain. When it throws, nothing is shown. */
  isRight?: (full: string) => boolean | Promise<boolean>;
};

/** A masked number, with the full one on request. It is gone again when the page closes. */
export function HiddenNumber({ employeeId, field, masked, what, isRight = () => true }: HiddenNumberProps) {
  const queryClient = useQueryClient();
  const [full, setFull] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const action = full ? 'Hide' : 'Show full number';

  async function show() {
    setLoading(true);
    try {
      const number = await revealEmployeeNumber(employeeId, field);
      void queryClient.invalidateQueries({ queryKey: ['hr-history'] });
      if (await isRight(number)) return setFull(number);
      showActionError({ message: 'The account has just changed. Look at it again first.' });
      for (const root of ['employees', 'payroll']) void queryClient.invalidateQueries({ queryKey: [root] });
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
