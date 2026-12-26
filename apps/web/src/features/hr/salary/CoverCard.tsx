import { useState, type ReactNode } from 'react';
import { useAcceptCovers, type AcceptedPerson, type OpenCover } from '@/hooks/use-employee-pay';
import { showActionSuccess } from '@/lib/action-feedback';
import { formatDate, formatMonth } from '../data/dates';
import { dayOf } from '../job/job-text';
import { saveProblem } from '../roster/save-problem';
import { Banner, Button, Card, CardTitle, TextLink } from '../ui/basics';
import { focusCard } from '../ui/dialogs';
import { openText } from './salary-text';

type Decision = { month: string; state: 'PAST' | 'CURRENT' | 'COMING'; reason: string | null; by: string; at: string };

type Proposal<Kind> = { month: string; cover: Kind; until: string | null };

type CoverCardProps<Line extends Decision, Kind> = {
  scheme: 'PF' | 'ESI';
  /** In place of everything else, for whoever is not told. */
  notTold?: string;
  /** Whether proposals are told, so that without one there is nothing to decide. */
  tellsOpen: boolean;
  /** Null: the company is not registered. */
  about: { covers: Line[]; open: OpenCover<Kind> | null } | null;
  mayDecide: boolean;
  /** What a proposal means, in a few words. */
  textOf: (proposal: { cover: Kind; until: string | null }) => string;
  /** What a decision means, as whole sentences. */
  lineText: (line: Line) => string;
  /** The proposal as it goes back when it is accepted. */
  accepted: (proposal: Proposal<Kind>) => AcceptedPerson;
  onDecide: () => void;
};

/** Whether a person is in PF, or in ESI: what needs a decision, what holds now, what is coming and what was before. */
export function CoverCard<Line extends Decision, Kind extends string>({ scheme, notTold, tellsOpen, about, mayDecide, textOf, lineText, accepted, onDecide: openWindow }: CoverCardProps<Line, Kind>) {
  const [showsEarlier, setShowsEarlier] = useState(false);
  /** Why a proposal was not saved. It stays when somebody else has decided meanwhile and nothing is open any more. */
  const [problem, setProblem] = useState('');
  if (notTold) return <Frame scheme={scheme}><p>{notTold}</p></Frame>;
  if (!about) {
    return <Frame scheme={scheme}><p>The company is not registered for {scheme}.</p><div><TextLink to="/hr/payroll/setup">Open Pay setup</TextLink></div></Frame>;
  }
  const { covers, open } = about;
  const onDecide = () => { setProblem(''); openWindow(); };
  const inState = (state: Decision['state']) => covers.filter((line) => line.state === state);
  const [current, coming, earlier] = [inState('CURRENT').at(0), inState('COMING'), inState('PAST')];
  const others = (lines: Line[]) => lines.map((line) => (
    <li key={line.month}>
      <p className="break-words">From {formatMonth(line.month)}: {lineText(line)}</p>
      <Entered line={line} />
    </li>
  ));
  return (
    <Frame scheme={scheme} action={mayDecide && <Button look="secondary" size="small" aria-label={`Change ${scheme}`} onClick={onDecide}>Change</Button>}>
      {open && <OpenMonth open={open} title={openText(open, textOf)} mayDecide={mayDecide} accepted={accepted} onDecide={onDecide} onProblem={setProblem} />}
      {problem && <Banner tone="danger" title={problem} />}
      {current && <div><p className="break-words font-semibold">{lineText(current)}</p><Entered line={current} /></div>}
      {!current && !open && <p>{tellsOpen ? 'Nothing to decide.' : 'Not decided yet.'}</p>}
      {coming.length > 0 && <ul className="flex flex-col gap-3">{others(coming)}</ul>}
      {earlier.length > 0 && (
        <div>
          <Button look="secondary" size="small" aria-expanded={showsEarlier} onClick={() => setShowsEarlier(!showsEarlier)}>{showsEarlier ? 'Hide earlier decisions' : 'Show earlier decisions'}</Button>
          {showsEarlier && <ul className="mt-3 flex flex-col gap-3">{others(earlier)}</ul>}
        </div>
      )}
    </Frame>
  );
}

function Frame({ scheme, action, children }: { scheme: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Card tabIndex={-1} aria-label={scheme}>
      <CardTitle action={action}>{scheme}</CardTitle>
      <div className="hr-sub flex flex-col gap-3 border-t border-hr-pressed px-4 py-3">{children}</div>
    </Card>
  );
}

function Entered({ line: { month, reason, by, at } }: { line: Decision }) {
  return (
    <>
      <p className="hr-foot mt-1 text-hr-muted">Decided for {formatMonth(month)} by {by} on {formatDate(dayOf(at))}</p>
      {reason && <p className="mt-1 wrap-anywhere">Reason: {reason}</p>}
    </>
  );
}

type OpenMonthProps<Kind> = { open: OpenCover<Kind>; title: string; mayDecide: boolean; accepted: (proposal: Proposal<Kind>) => AcceptedPerson; onDecide: () => void; onProblem: (problem: string) => void };

function OpenMonth<Kind>({ open: { month, cover, until, why }, title, mayDecide, accepted, onDecide, onProblem }: OpenMonthProps<Kind>) {
  const accept = useAcceptCovers();

  async function submit(proposal: Proposal<Kind>) {
    onProblem('');
    try {
      const { left } = await accept.mutateAsync([accepted(proposal)]);
      if (left.length) onProblem(left[0].text);
      else showActionSuccess({ message: 'Proposal accepted' });
    } catch (err: unknown) {
      onProblem(saveProblem(err, []).window);
    }
  }
  return (
    <div className="flex flex-col gap-3 rounded-hr-control bg-hr-subtle px-4 py-3">
      <div>
        <p className="break-words font-semibold">{title}</p>
        <p className="mt-1 break-words">{why}</p>
      </div>
      {mayDecide && (
        <div className="flex flex-wrap gap-3">
          {/* Both buttons go once it is decided. */}
          {cover && <Button size="small" busy={accept.isPending && 'Accepting'} onClick={(event) => { focusCard(event.currentTarget); void submit({ month, cover, until }); }}>Accept</Button>}
          <Button look="secondary" size="small" disabled={accept.isPending} onClick={(event) => { focusCard(event.currentTarget); onDecide(); }}>{cover ? 'Choose something else' : 'Choose'}</Button>
        </div>
      )}
    </div>
  );
}
