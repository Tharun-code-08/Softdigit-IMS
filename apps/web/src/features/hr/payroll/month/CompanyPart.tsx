import type { CompanyPart } from '@/hooks/use-payroll';
import { Card, DetailList, DetailRow } from '../../ui/basics';
import { rupees } from '../payroll-format';

type Paid = CompanyPart & { pfAdmin?: string | null };
const ROWS: [keyof Paid, string][] = [
  ['pf', 'PF'], ['pension', 'Pension'], ['insurance', 'Insurance'], ['pfAdmin', 'Admin charge'], ['esi', 'ESI'], ['welfareFund', 'Welfare fund'], ['missedPf', 'PF of earlier months'],
];
const rowsOf = (paid: Paid) => ROWS.filter(([key]) => Number(paid[key] ?? 0) !== 0);

function PaidList({ paid }: { paid: Paid }) {
  return (
    <DetailList>
      {rowsOf(paid).map(([key, label]) => <DetailRow key={key} label={label}>{rupees(paid[key])}</DetailRow>)}
      <DetailRow label="Together">{rupees(paid.total)}</DetailRow>
    </DetailList>
  );
}

/** What the company pays for all payslips of a run, on top of the pay. */
export function CompanyCard({ paid }: { paid: CompanyPart & { pfAdmin: string | null } }) {
  if (rowsOf(paid).length === 0) return null;
  return (
    <Card aria-label="Paid by the company on top" className="p-5">
      <h2 className="hr-headline">Paid by the company on top</h2>
      <p className="hr-sub mb-3 mt-1 text-hr-muted">None of it is taken from anybody&apos;s pay.</p>
      <PaidList paid={paid} />
      {paid.pfAdmin === null && <p className="hr-foot mt-3 text-hr-muted">Only the Owner sees the admin charge of this run, because it holds hidden pay.</p>}
    </Card>
  );
}

/** The same for one payslip. */
export function CompanySection({ paid }: { paid: CompanyPart }) {
  if (rowsOf(paid).length === 0) return null;
  return (
    <section>
      <h3 className="hr-headline">Paid by the company</h3>
      <p className="hr-foot mb-3 text-hr-muted">On top of the pay. None of it is taken from it.</p>
      <PaidList paid={paid} />
    </section>
  );
}
