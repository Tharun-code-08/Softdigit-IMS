import { useState } from 'react';
import { formatDay } from '../data/dates';
import { matches, SearchBox } from '../pages/shared';
import { Badge, Button, EmptyState } from '../ui/basics';
import { SelectField } from '../ui/fields';
import { Loaded } from '../ui/page';
import { DataTable, PersonCell, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { ANSWER_STATUS, BANK_STATUS, FILTERS } from './notice-text';
import type { Notice, PersonAnswer } from './notice-types';
import { PaperDialog } from './NoticeDialogs';
import { useNoticePeople } from './use-notice';

/** Who has read it. "Read" is what the person said, and the page never calls it consent. */
export function NoticePeople({ versions, today }: { versions: Notice[]; today: string }) {
  const [shown, setShown] = useParam('show', 'ALL');
  const filter = FILTERS.find((entry) => entry.value === shown)?.value ?? 'ALL';
  const people = useNoticePeople(filter);
  const [search, setSearch] = useState('');
  const [signing, setSigning] = useState<PersonAnswer | null>(null);

  const columns: Column<PersonAnswer>[] = [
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
    { key: 'paper', header: <span className="sr-only">Actions</span>, width: 170, right: true, cell: (row) => <Button look="tertiary" size="small" aria-label={`Signed on paper: ${row.name}`} onClick={() => setSigning(row)}>Signed on paper</Button> },
  ];

  if (versions.length === 0) return <EmptyState icon="people" title="Nobody can read it yet" body="Publish a notice first. Then this list shows who has read it." />;
  return (
    <>
      <div className="flex flex-wrap items-center gap-4">
        <SearchBox value={search} onChange={setSearch} placeholder="Search people" className="w-full sm:w-[280px]" />
        <SelectField label="Answer" hideLabel value={filter} onChange={setShown} options={FILTERS} className="w-full sm:w-[300px]" />
      </div>
      <Loaded query={people}>
        {(rows) => {
          const found = rows.filter((row) => matches(row.name, search));
          return found.length === 0
            ? <EmptyState icon="people" title="Nobody here" body="Nobody fits this filter and search." action={<Button look="secondary" onClick={() => { setShown('ALL'); setSearch(''); }}>Show everybody</Button>} />
            : <DataTable caption="Answers to the privacy notice" columns={columns} rows={found} rowKey={(row) => row.employeeId} />;
        }}
      </Loaded>
      {signing && <PaperDialog person={signing} versions={versions} today={today} onClose={() => setSigning(null)} />}
    </>
  );
}
