import { useOpeningTotals } from '@/hooks/use-opening-totals';
import { ButtonLink, Card, CardTitle } from '../../ui/basics';
import { Loaded } from '../../ui/page';
import { people } from '../payroll-format';
import { openingPath } from './totals-form';

/** On Pay setup: how many people have no opening totals. `asked`: the month that somebody chose there, or ''. */
export function OpeningCard({ asked }: { asked: string }) {
  const query = useOpeningTotals({ firstMonth: asked, onlyMissing: true });
  if (query.data === null) return null;
  return (
    <Card>
      <CardTitle action={<ButtonLink look="secondary" size="small" to={openingPath(asked, !!query.data?.missing)}>Open the opening totals</ButtonLink>}>Opening totals</CardTitle>
      <div className="hr-sub flex flex-col gap-3 border-t border-hr-pressed px-4 py-3">
        <p className="text-hr-muted">What each person was paid in this tax year before the new payroll, and in the one before.</p>
        <Loaded query={query}>
          {(totals) => {
            if (!totals) return null;
            const { missing, tellsAll } = totals;
            if (missing) return <p className="font-semibold">{people(missing)} {missing === 1 ? 'has' : 'have'} none yet.</p>;
            return <p>{tellsAll ? 'Everybody has them.' : 'Nobody else is missing here. The Owner sees whether everybody has them.'}</p>;
          }}
        </Loaded>
      </div>
    </Card>
  );
}
