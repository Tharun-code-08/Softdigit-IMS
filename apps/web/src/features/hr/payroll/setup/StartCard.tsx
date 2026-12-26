import { useState } from 'react';
import { usePaySetup, type PaySetup } from '@/hooks/use-pay-setup';
import { hasPermission } from '@/lib/permissions';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { formatMonth } from '../../data/dates';
import { Badge, Button, Card, CardTitle, TextLink } from '../../ui/basics';
import { SelectField, type Option } from '../../ui/fields';
import { Loaded } from '../../ui/page';
import { OpenPoints, StartDialog, TakeBackStartDialog } from './StartDialogs';

type StartCardProps = {
  firstMonth: string | null;
  /** The month that the page is about. */
  month: string;
  /** The same when somebody chose it, else ''. */
  asked: string;
  months: Option[];
  onMonth: (month: string) => void;
};

/** What is still missing for a month, and the start with it. Afterwards: since when the new payroll makes the runs. */
export function StartCard({ firstMonth, month, asked, months, onMonth }: StartCardProps) {
  const isOwner = useAuthStore((s) => isOwnerUser(s.user));
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage'));
  const query = usePaySetup(asked);
  /** What the window was opened with. It stays when the list behind it changes. */
  const [starting, setStarting] = useState<PaySetup | null>(null);
  const [takingBack, setTakingBack] = useState<PaySetup | null>(null);
  return (
    <Card>
      <CardTitle action={query.data && (query.data.missing.length > 0 || query.data.tellsCovers !== false) && <Badge status={query.data.missing.length ? 'setup-missing' : 'setup-done'} />}>New payroll</CardTitle>
      <div className="hr-sub flex flex-col gap-3 border-t border-hr-pressed px-4 py-3">
        {firstMonth ? (
          <>
            <p className="font-semibold">The new payroll makes the runs from {formatMonth(firstMonth)} on. Months before it stay as they are.</p>
            <p>Payments are not ready yet.</p>
          </>
        ) : (
          <SelectField label="First month" helper="From this month on the new payroll makes the runs. Months before it stay as they are." value={month} onChange={onMonth} options={months} className="w-full max-w-[420px]" />
        )}
        <Loaded query={query}>
          {(setup) => {
            if (!setup) return null;
            const nothingMissing = setup.missing.length === 0;
            // The same whether somebody is undecided or not.
            const isUntold = nothingMissing && setup.tellsCovers === false;
            const canStart = !firstMonth && nothingMissing && !isUntold;
            return (
              <>
                {setup.missing.length > 0 && <div><p>Still missing for {formatMonth(setup.month)}:</p><OpenPoints points={setup.missing} /></div>}
                {isUntold && <p>Nothing else is missing here. The Owner sees whether PF and ESI are decided for everybody.</p>}
                {canStart && <p>The days, PF, ESI and professional tax are ready for {formatMonth(setup.month)}. The start also looks at the pay parts, the pay of each person and the runs.</p>}
                {isOwner && canStart && <div><Button onClick={() => setStarting(setup)}>Start the new payroll</Button></div>}
                {isOwner && firstMonth && <div><Button look="secondary" size="small" onClick={() => setTakingBack(setup)}>Take the start back</Button></div>}
              </>
            );
          }}
        </Loaded>
        {canManage && !firstMonth && <p>You can <TextLink to="/hr/payroll/trial">try a month</TextLink> first, beside the present run. Nothing of it is saved.</p>}
        {!isOwner && !firstMonth && <p className="text-hr-muted">Only the Owner starts it.</p>}
      </div>
      {starting && <StartDialog setup={starting} onClose={() => setStarting(null)} />}
      {takingBack && <TakeBackStartDialog setup={takingBack} onClose={() => setTakingBack(null)} />}
    </Card>
  );
}
