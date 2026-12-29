import { useState } from 'react';
import { useHrNoticeAvailable, useNotice, type Notice, type NoticeState } from '@/hooks/use-hr-notice';
import { formatRegionalDate } from '@/lib/format-money';
import { formatDay } from '../data/dates';
import { useHrCan } from '../door/use-hr-can';
import { companyToday } from '../payroll/payroll-format';
import { Badge, Banner, Button, ButtonLink, Card, EmptyState, Note } from '../ui/basics';
import { HrIcon } from '../ui/icons';
import { Loaded, PageHeader, Segmented } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { notReady } from './notice-text';
import { PublishDialog, TakeBackNoticeDialog } from './NoticeDialogs';
import { NoticeEditor } from './NoticeEditor';
import { NoticePeople } from './NoticePeople';
import { NoticePreview } from './NoticePreview';

const VIEWS = ['Text and versions', 'Who has read it'] as const;

/** The text people read before they check in, and what they answered. */
export function PrivacyNoticePage() {
  const available = useHrNoticeAvailable(true);
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Privacy notice' }]}
        title="Privacy notice"
        subtitle="What you collect about your staff, and why. Everybody reads it before they check in."
      />
      <Loaded query={available}>
        {(isOn) => (isOn
          ? <PrivacyNotice />
          : <EmptyState icon="shield" title="The privacy notice is not switched on" body="Once it is switched on for your company, you write the notice here and see who has read it." action={<ButtonLink to="/hr/employees">Open employees</ButtonLink>} />)}
      </Loaded>
    </>
  );
}

function PrivacyNotice() {
  const today = companyToday();
  // In a company with an HR role an Admin may read all of this, but not change it.
  const mayChange = useHrCan().changePeople;
  const notice = useNotice();
  const [view, setView] = useParam('view', VIEWS[0]);
  const [editing, setEditing] = useState(false);
  return (
    <Loaded query={notice}>
      {(state) => {
        // Newest first, also those that are over.
        const versions = [state.coming, state.current, ...state.earlier].filter((entry) => entry !== null);
        if (editing) return <NoticeEditor start={state.draft ?? versions[0] ?? null} version={state.draft?.version ?? null} onClose={() => setEditing(false)} />;
        return (
          <>
            <Segmented label="Privacy notice" value={view === VIEWS[1] ? VIEWS[1] : VIEWS[0]} onChange={setView} options={VIEWS} />
            {!mayChange && <Note icon="lock">Only the Owner and HR can change the notice or record a signature.</Note>}
            {view === VIEWS[1]
              ? <NoticePeople versions={versions} today={today} mayChange={mayChange} />
              : <TextAndVersions state={state} versions={versions} today={today} mayChange={mayChange} onEdit={() => setEditing(true)} />}
          </>
        );
      }}
    </Loaded>
  );
}

type Open = { window: 'preview' | 'publish' } | { window: 'view' | 'take-back'; notice: Notice } | null;

type TextAndVersionsProps = { state: NoticeState; versions: Notice[]; today: string; mayChange: boolean; onEdit: () => void };

function TextAndVersions({ state, versions, today, mayChange, onEdit }: TextAndVersionsProps) {
  const { draft, coming, current } = state;
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const missing = draft ? Object.entries(notReady(draft)) : [];
  const waits = coming && `Version ${coming.version} is coming on ${formatDay(coming.from)}. Only one can wait, so take it back or let it start first.`;

  const columns: Column<Notice>[] = [
    {
      key: 'version', header: 'Version',
      cell: (row) => <span className="flex flex-wrap items-center gap-3"><span className="hr-sub-strong">Version {row.version}</span><Badge status={row === coming ? 'upcoming' : row === current ? 'current' : 'ended'} /></span>,
    },
    { key: 'from', header: 'First day', width: 170, cell: (row) => formatDay(row.from) },
    { key: 'languages', header: 'Languages', width: 150, cell: (row) => (row.textTamil ? 'English, Tamil' : 'English') },
    { key: 'published', header: 'Published', width: 190, cell: (row) => <>{formatRegionalDate(row.publishedAt)}<span className="hr-foot block text-hr-muted">{row.publishedBy}</span></> },
    {
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 200, right: true,
      cell: (row) => (
        <span className="inline-flex">
          {mayChange && row === coming && <Button look="tertiary" size="small" aria-label={`Take back version ${row.version}`} onClick={() => setOpen({ window: 'take-back', notice: row })}>Take back</Button>}
          <Button look="tertiary" size="small" aria-label={`Read version ${row.version}`} onClick={() => setOpen({ window: 'view', notice: row })}>Read</Button>
        </span>
      ),
    },
  ];

  return (
    <>
      {!current && <Banner tone="warning" title="No notice is in force" message={coming ? `Version ${coming.version} starts on ${formatDay(coming.from)}.` : 'Publish one before people check in with the phone app.'} />}
      <Card className="p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="hr-headline flex-1">{draft ? 'Draft of the next version' : 'Next version'}</h2>
          {draft && <Button look="tertiary" size="small" onClick={() => setOpen({ window: 'preview' })}>Preview</Button>}
          {mayChange && <Button look="secondary" size="small" icon="edit" onClick={onEdit}>{draft ? 'Edit draft' : 'Write a new version'}</Button>}
          {mayChange && draft && <Button size="small" disabled={missing.length > 0 || Boolean(coming)} onClick={() => setOpen({ window: 'publish' })}>Publish</Button>}
        </div>
        {!draft && <p className="hr-sub mt-2 text-hr-muted">{versions.length ? 'It starts with the text of the newest version. People see it only after you publish it.' : 'People see it only after you publish it.'}</p>}
        {draft && missing.length === 0 && !waits && <p className="hr-sub mt-2 flex items-center gap-2"><HrIcon name="check-circle" size={18} className="text-hr-success" />Ready to publish</p>}
        {(missing.length > 0 || (draft && waits)) && (
          <ul aria-label="Before you can publish" className="hr-sub mt-3 flex flex-col gap-2">
            {[...missing.map(([, text]) => text), ...(waits ? [waits] : [])].map((text) => (
              <li key={text} className="flex items-start gap-2"><HrIcon name="warning" size={18} className="shrink-0 text-hr-warning" />{text}</li>
            ))}
          </ul>
        )}
      </Card>
      {versions.length > 0
        ? <DataTable caption="Versions of the privacy notice" columns={columns} rows={versions} rowKey={(row) => row.id} onOpen={(row) => setOpen({ window: 'view', notice: row })} />
        : <EmptyState icon="shield" title="No version yet" body="Every version you publish stays in this list." />}
      {open?.window === 'preview' && draft && <NoticePreview title="Draft" subtitle="As people read it on the phone" notice={draft} onClose={close} />}
      {open?.window === 'publish' && draft && <PublishDialog draft={draft} before={versions[0] ?? null} today={today} onClose={close} />}
      {open?.window === 'view' && <NoticePreview title={`Version ${open.notice.version}`} subtitle={`From ${formatDay(open.notice.from)}`} notice={open.notice} onClose={close} />}
      {open?.window === 'take-back' && <TakeBackNoticeDialog notice={open.notice} onClose={close} />}
    </>
  );
}
