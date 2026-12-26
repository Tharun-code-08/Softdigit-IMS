import { useRef, useState } from 'react';
import { useConfirmLeaveYear, useLeaveYear, useLeaveYears, type CarriedOver, type Ending, type LeaveYear } from '@/hooks/use-leave-years';
import { showActionSuccess } from '@/lib/action-feedback';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { ListFoot } from '../approvals/list-parts';
import { stampText } from '../attendance/clock';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { formatDate } from '../data/dates';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button, Card, CardTitle, EmptyState, Note } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { SelectField, TextArea, TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, PersonCell, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { daysText } from './leave-text';
import { LeaveTabs } from './LeaveTabs';

/** 2026, or 2026-27 where the leave year does not start in January. */
export const yearName = ({ from, to }: Pick<LeaveYear, 'from' | 'to'>) => (from.slice(0, 4) === to.slice(0, 4) ? from.slice(0, 4) : `${from.slice(0, 4)}-${to.slice(2, 4)}`);
const keyOf = ({ person, type }: Pick<Ending, 'person' | 'type'>) => `${person.employeeId} ${type.id}`;
type Changes = Record<string, CarriedOver>;

/** The end of a leave year: what comes over, what lapses, and the yes of HR. */
export function YearEndPage() {
  const years = useLeaveYears();
  const [asked, setYear] = useParam('year');
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Leave' }, { label: 'Year end' }]}
        title="Leave year end"
        subtitle="What is left goes into the next leave year up to the limit of its type, and the rest lapses. People can use what comes over before you confirm it."
      />
      <LeaveTabs />
      <NotUpToDate query={years} />
      <Loaded query={years}>
        {({ years: over, nextEnd }) => {
          if (over.length === 0) return <EmptyState icon="calendar" title="No leave year is over yet" body={`The first one ends on ${formatDate(nextEnd)}. After that you confirm here what comes over.`} />;
          // The oldest one that waits comes first.
          const year = over.find((one) => String(one.year) === asked) ?? [...over].reverse().find(({ confirmedAt, open }) => !confirmedAt || open > 0) ?? over[0];
          return (
            <>
              {over.length > 1 && <SelectField label="Leave year" value={String(year.year)} onChange={setYear} options={over.map((one) => ({ value: String(one.year), label: `${yearName(one)}${one.confirmedAt ? (one.open ? ': changed since it was confirmed' : ': confirmed') : ': not confirmed'}` }))} className="w-full sm:w-[340px]" />}
              <Year key={year.year} year={year} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function Year({ year }: { year: LeaveYear }) {
  const [type, setType] = useParam('type');
  const [changes, setChanges] = useState<Changes>({});
  const [changing, setChanging] = useState<Ending | null>(null);
  const [confirming, setConfirming] = useState(false);
  const list = useLeaveYear({ year: year.year, typeId: type || undefined });
  const chosen = Object.values(changes);
  const mayConfirm = !year.whyNot || (year.whyNot.code === 'ALREADY_CONFIRMED' && chosen.length > 0);
  return (
    <>
      <Card>
        <CardTitle action={mayConfirm && list.data && <Button size="small" icon="check" onClick={() => setConfirming(true)}>Confirm the year</Button>}>
          {formatDate(year.from)} to {formatDate(year.to)}
        </CardTitle>
        <div className="hr-sub flex flex-col gap-3 border-t border-hr-pressed px-4 py-3">
          <p>{year.confirmedAt ? `Confirmed by ${year.confirmedBy ?? 'a former user'}, ${stampText(year.confirmedAt)}.` : 'Not confirmed yet.'}{year.confirmedAt && year.open > 0 ? ` ${year.open === 1 ? '1 number has' : `${year.open} numbers have`} changed since.` : ''}</p>
          {year.whyNot && year.whyNot.code !== 'ALREADY_CONFIRMED' && <Note icon="lock">{year.whyNot.text}</Note>}
          {chosen.length > 0 && <p>You have changed {chosen.length === 1 ? '1 number. It counts' : `${chosen.length} numbers. They count`} once you confirm the year.</p>}
        </div>
      </Card>
      <NotUpToDate query={list} />
      <Loaded query={list}>
        {({ lines, types }) => (
          <>
            {types.length > 1 && <SelectField label="Leave type" value={type || 'all'} onChange={(next) => setType(next === 'all' ? null : next)} options={[{ value: 'all', label: 'All types' }, ...types.map(({ id, name }) => ({ value: id, label: name }))]} className="w-full sm:w-[260px]" />}
            {lines.length === 0
              ? <EmptyState icon="check-circle" title="Nobody had days left" body="Nothing comes over from this year, and nothing lapses." />
              : (
                <DataTable caption={`What was left on ${formatDate(year.to)}`} columns={columnsOf(changes, setChanging)} rows={lines} rowKey={keyOf}>
                  <ListFoot list={list} text={`${lines.length} shown. Whoever left by the last day of the year is not here: those days belong to the final pay`} />
                </DataTable>
              )}
          </>
        )}
      </Loaded>
      {changing && (
        <CarriedOverDialog
          line={changing}
          now={changes[keyOf(changing)]}
          onSave={(next) => { setChanges((all) => { const { [keyOf(changing)]: _, ...others } = all; return next ? { ...others, [keyOf(changing)]: next } : others; }); setChanging(null); }}
          onClose={() => setChanging(null)}
        />
      )}
      {confirming && list.data && <ConfirmDialog year={year} checked={list.data.checked} changes={chosen} onDone={() => { setChanges({}); setConfirming(false); }} onClose={() => setConfirming(false)} />}
    </>
  );
}

function columnsOf(changes: Changes, onChange: (line: Ending) => void): Column<Ending>[] {
  const overOf = (line: Ending) => changes[keyOf(line)]?.carriedOver ?? line.carriedOver;
  // The days of the person can have changed since HR typed the number.
  const isPossible = (line: Ending) => overOf(line) >= line.least && overOf(line) <= line.left;
  // Hundredths, as the server counts them.
  const lapsesOf = (line: Ending) => Math.round((line.left - overOf(line)) * 100) / 100;
  return [
    { key: 'name', header: 'Name', width: 220, cell: ({ person }) => <PersonCell name={person.name} sub={person.employeeCode} /> },
    { key: 'type', header: 'Leave type', cell: ({ type, rejectedDays }) => <>{type.name}{rejectedDays > 0 && <span className="hr-foot block text-hr-muted">{daysText(rejectedDays)} asked for in this year and rejected</span>}</> },
    { key: 'left', header: 'Left', width: 90, cell: ({ left }) => left },
    { key: 'over', header: 'Comes over', width: 130, cell: (line) => <>{overOf(line)}{changes[keyOf(line)] && (isPossible(line) ? <span className="hr-foot block text-hr-muted">Changed from {line.carriedOver}</span> : <span className="hr-foot block text-hr-danger">Change it again: {line.least} to {line.left}</span>)}</> },
    { key: 'lapses', header: 'Lapses', width: 90, cell: (line) => (changes[keyOf(line)] && !isPossible(line) ? '—' : lapsesOf(line) || '—') },
    { key: 'change', header: 'Change', width: 110, cell: (line) => (line.canChange ? <Button look="tertiary" size="small" aria-label={`Change: ${line.person.name}, ${line.type.name}`} onClick={() => onChange(line)}>Change</Button> : '') },
  ];
}

/** Another number than the one by the rules. It is sent with the yes to the year. */
function CarriedOverDialog({ line, now, onSave, onClose }: { line: Ending; now?: CarriedOver; onSave: (next: CarriedOver | null) => void; onClose: () => void }) {
  const [days, setDays] = useState(String(now?.carriedOver ?? line.carriedOver));
  const [reason, setReason] = useState(now?.reason ?? '');
  const [errors, setErrors] = useState<{ days?: string; reason?: string }>({});
  function submit() {
    const carriedOver = Number(days);
    const isFine = days.trim() !== '' && carriedOver >= line.least && carriedOver <= line.left && Math.round(carriedOver * 100) / 100 === carriedOver;
    const isSame = isFine && carriedOver === line.carriedOver;
    const found = { ...(!isFine && { days: `Type days from ${line.least} to ${line.left}.` }), ...(!isSame && !reason.trim() && { reason: 'Write why.' }) };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    onSave(isSame ? null : { employeeId: line.person.employeeId, typeId: line.type.id, carriedOver, reason: reason.trim() });
  }
  return (
    <Modal title="Change what comes over" subtitle={`${line.person.name}, ${line.type.name}: ${daysText(line.left)} left`} onClose={onClose} onSubmit={submit} footer={<><CancelButton busy={false} onClick={onClose} /><Button type="submit">Use this number</Button></>}>
      <TextField label="Days that come over" inputMode="decimal" autoComplete="off" value={days} onChange={setDays} error={errors.days} helper={`From ${line.least} to ${line.left}. The rest lapses.${line.least > 0 ? ' Fewer would take days that the law gives, or that are used already.' : ''}`} />
      <TextArea label="Reason" helper="Required. It stands in the change history." maxLength={500} value={reason} onChange={setReason} error={errors.reason} />
    </Modal>
  );
}

/** `checked`: of the numbers that stood there when the window opened. After a refusal the page behind it shows others, which HR has to see first. */
function ConfirmDialog({ year, checked: now, changes, onDone, onClose }: { year: LeaveYear; checked: string; changes: CarriedOver[]; onDone: () => void; onClose: () => void }) {
  const confirm = useConfirmLeaveYear();
  const [checked] = useState(now);
  const sent = useRef<RequestKey | null>(null);
  const [problem, setProblem] = useState(NO_PROBLEM);
  async function submit() {
    const body = { year: year.year, checked, changes };
    sent.current = requestKeyFor(sent.current, body);
    setProblem(NO_PROBLEM);
    try {
      await confirm.mutateAsync({ ...body, key: sent.current.key });
      showActionSuccess({ message: `The leave year ${yearName(year)} is confirmed` });
      onDone();
    } catch (err: unknown) {
      setProblem(saveProblem(err, []));
    }
  }
  const busy = confirm.isPending;
  return (
    <Modal title={`Confirm the leave year ${yearName(year)}?`} busy={busy} onClose={onClose} onSubmit={() => void submit()} footer={<><CancelButton busy={busy} onClick={onClose} /><Button type="submit" busy={busy && 'Confirming'}>Confirm</Button></>}>
      <p className="hr-body">This counts for everybody, not only for the people or the type that you see now. What comes over and what lapses is written down for each person.</p>
      <p className="hr-body">{changes.length === 0 ? 'All numbers are those by the rules.' : `${changes.length === 1 ? '1 number is' : `${changes.length} numbers are`} yours, all others are those by the rules.`} If a day of this year changes later, the difference waits here again.</p>
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}
