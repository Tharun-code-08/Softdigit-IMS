import type { PaymentFile, RunPayment } from '@/hooks/use-run-payments';
import { Checkbox } from '../../ui/fields';
import { fileText, filesOf, notPaidText } from './payment-text';

type TicksProps = { payments: readonly RunPayment[]; files: readonly PaymentFile[]; /** The file that has just paid them. */ paidBy?: string | null; said: ReadonlySet<string>; onSay: (said: ReadonlySet<string>) => void };

/** One tick for each file that these people stand in. Nobody leaves a file without it. */
export function NotPaidTicks({ payments, files, paidBy, said, onSay }: TicksProps) {
  return filesOf(payments, paidBy).map(({ id, names }) => (
    <Checkbox
      key={id}
      showLabel
      label={notPaidText(names, fileText(files, id))}
      checked={said.has(id)}
      onChange={(on) => {
        const next = new Set(said);
        if (on) next.add(id); else next.delete(id);
        onSay(next);
      }}
    />
  ));
}

export const isSaid = (payments: readonly RunPayment[], said: ReadonlySet<string>, paidBy: string | null = null) => filesOf(payments, paidBy).every(({ id }) => said.has(id));
export const SAY_FIRST = 'Say first what the bank did with the file.';
