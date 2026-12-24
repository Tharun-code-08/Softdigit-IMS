import { useState } from 'react';
import { useNoticePeople, type Notice, type NoticePerson } from '@/hooks/use-hr-notice';
import { formatDay } from '../data/dates';
import { useOwnRecord } from '../door/use-hr-can';
import { Badge, Button, EmptyState, LoadProblem } from '../ui/basics';
import { SelectField, TextField } from '../ui/fields';
import { Loaded } from '../ui/page';
import { DataTable, PersonCell, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { useSearchBox } from '../ui/use-search-box';
import { ANSWER_STATUS, BANK_STATUS, FILTERS } from './notice-text';
import { PaperDialog } from './NoticeDialogs';

/** Who has read it. "Read" is what the person said, and the page never calls it consent. */
export function NoticePeople({ versions, today, mayChange }: { versions: Notice[]; today: string; mayChange: boolean }) {
  const [shown, setShown] = useParam('show', 'ALL');
  const filter = FILTERS.find((entry) => entry.value === shown)?.value ?? 'ALL';
  const [typed, setTyped, search] = useSearchBox();
  const people = useNoticePeople({ state: filter === 'ALL' ? undefined : filter, search });
  const [signing, setSigning] = useState<NoticePerson | null>(null);
  const isOwn = useOwnRecord();

  const columns: Column<NoticePerson>[] = [
    { key: 'person', header: 'Employee', cell: (row) => <PersonCell name={row.name} sub={row.shop ?? 'No shop'} /> },
    {
      key: 'notice', header: 'Notice', width: 270,
      cell: (row) => (
        <span className="flex flex-col items-start gap-1">
          <Badge status={row.answer ? ANSWER_STATUS[row.answer] : 'not-read'} />
          <span className="hr-foot text-hr-muted">{row.version ? `Version ${row.version}, ${formatDay(row.at!)}, ${row.how === 'PAPER' ? 'on paper' : 'in the app'}` : 'No version so far'}</span>
          {row.answer === 'NOT_AGREED' && <span className="hr-foot">Talk to this person, then mark their days yourself.</span>}
        </span>
      ),
    },
    {
      key: 'bank', header: 'Bank account', width: 230,
      cell: (row) => (
        <span className="flex flex-col items-start gap-1">
          <Badge status={row.bank ? BANK_STATUS[row.bank] : 'bank-open'} />
          {row.bank === 'NO' && <span className="hr-foot">Empty the account, or get a new yes on paper.</span>}
        </span>
      ),
    },
    ...(mayChange ? [{ key: 'paper', header: <span className="sr-only">Actions</span>, width: 170, right: true, cell: (row: NoticePerson) => !isOwn({ id: row.employeeId }) && <Button look="tertiary" size="small" aria-label={`Signed on paper: ${row.name}`} onClick={() => setSigning(row)}>Signed on paper</Button> }] : []),
  ];

  if (versions.length === 0) return <EmptyState icon="people" title="Nobody can read it yet" body="Publish a notice first. Then this list shows who has read it." />;
  return (
    <>
      <div className="flex flex-wrap items-center gap-4">
        <TextField type="search" label="Search people" hideLabel leading="search" placeholder="Search people" value={typed} onChange={setTyped} className="w-full sm:w-[280px]" />
        <SelectField label="Answer" hideLabel value={filter} onChange={setShown} options={FILTERS} className="w-full sm:w-[300px]" />
      </div>
      <Loaded query={people}>
        {(rows) => (rows.length === 0
          ? <EmptyState icon="people" title="Nobody here" body="Nobody fits this filter and search." action={<Button look="secondary" onClick={() => { setShown('ALL'); setTyped(''); }}>Show everybody</Button>} />
          : (
            <DataTable caption="Answers to the privacy notice" columns={columns} rows={rows} rowKey={(row) => row.employeeId}>
              {people.isFetchNextPageError ? (
                <LoadProblem what="rest of the list" error={people.error} onRetry={() => void people.fetchNextPage()} />
              ) : people.hasNextPage && (
                <div className="flex justify-center border-t border-hr-pressed py-3">
                  <Button look="secondary" size="small" busy={people.isFetchingNextPage && 'Loading'} onClick={() => void people.fetchNextPage()}>Show more people</Button>
                </div>
              )}
            </DataTable>
          ))}
      </Loaded>
      {signing && <PaperDialog person={signing} versions={versions} today={today} onClose={() => setSigning(null)} />}
    </>
  );
}
