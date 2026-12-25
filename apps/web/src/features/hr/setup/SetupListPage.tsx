import { Link } from 'react-router-dom';
import { useSetupList, type SetupLine } from '@/hooks/use-setup-list';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { FROM_HR } from '../employees/form-link';
import { Badge, Banner, ButtonLink, Card, CardTitle, EmptyState } from '../ui/basics';
import { HrIcon } from '../ui/icons';
import { Loaded, PageHeader, Segmented } from '../ui/page';
import { useParam } from '../ui/use-param';
import { GROUPS, STATE, summaryOf, titleOf } from './setup-text';

const SHOWN = ['All', 'Still open'] as const;

/** What HR still has to enter. Nothing is ticked here: a line is done when the thing itself is entered. */
export function SetupListPage() {
  const list = useSetupList();
  return (
    <>
      <PageHeader crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Setup list' }]} title="Setup list" subtitle="What is entered, and what is still missing. Each line opens the page where you enter it." />
      <NotUpToDate query={list} />
      <Loaded query={list}>
        {(lines) => (lines
          ? <SetupGroups lines={lines} />
          : <EmptyState icon="check" title="The setup list is not switched on" body="Once it is switched on for your company, you see here what is entered and what is still missing." action={<ButtonLink to="/hr/employees">Open employees</ButtonLink>} />)}
      </Loaded>
    </>
  );
}

function SetupGroups({ lines }: { lines: SetupLine[] }) {
  const [show, setShow] = useParam('show', SHOWN[0]);
  const shown = show === SHOWN[1] ? SHOWN[1] : SHOWN[0];
  const visible = shown === 'All' ? lines : lines.filter((line) => line.state !== 'DONE');
  return (
    <>
      <Banner {...summaryOf(lines)} />
      <Segmented label="Lines" value={shown} onChange={setShow} options={SHOWN} />
      {visible.length === 0 && <EmptyState icon="check-circle" title="Nothing is open" body="Every line of the list is done." />}
      <div className="grid items-start gap-5 xl:grid-cols-2">
        {GROUPS.map(({ key, title }) => {
          const all = lines.filter((line) => line.group === key);
          const rows = visible.filter((line) => line.group === key);
          if (rows.length === 0) return null;
          return (
            <Card key={key} aria-label={title}>
              <CardTitle action={<span className="hr-sub text-hr-muted">{all.filter((line) => line.state === 'DONE').length} of {all.length} done</span>}>{title}</CardTitle>
              <ul>{rows.map((line) => <SetupRow key={line.key} line={line} />)}</ul>
            </Card>
          );
        })}
      </div>
    </>
  );
}

function SetupRow({ line }: { line: SetupLine }) {
  const title = titleOf(line);
  return (
    <li className="border-t border-hr-line">
      <Link to={line.to} state={FROM_HR} className="flex items-center gap-3 px-4 py-3 hover:bg-hr-subtle">
        <span className="min-w-0 flex-1">
          <span className="hr-body-medium block">{title}</span>
          {title !== line.text && <span className="hr-foot block text-hr-muted">{line.text}</span>}
        </span>
        <Badge status={STATE[line.state]} />
        <HrIcon name="chevron" size={16} className="shrink-0 text-hr-muted" />
      </Link>
    </li>
  );
}
