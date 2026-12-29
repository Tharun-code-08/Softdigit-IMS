import { useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { useHrShops } from '@/hooks/use-hr-setup';
import { OPEN_KINDS, useClosedPeople, useClosesMonths, useClosingMonths, useOpenLines, type ClosedPerson, type ClosingMonth, type OpenKind, type OpenLine, type PaidDay } from '@/hooks/use-hr-months';
import { useHrSettings } from '@/hooks/use-hr-settings';
import { ListFoot } from '../approvals/list-parts';
import { lengthText } from '../attendance/day-text';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { ALL_SHOPS, ShopField, shopIdOf } from '../attendance/ShopField';
import { useAttendanceExport } from '../attendance/use-export';
import { daysInMonth, formatDay, formatDayShort, formatMonth } from '../data/dates';
import { companyToday } from '../payroll/payroll-format';
import { Badge, Banner, Button, ButtonLink, Card, CardTitle, EmptyState, LoadProblem, Note, TextLink } from '../ui/basics';
import { FilterChips, SelectField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, PersonCell, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { LockMonthDialog, PaidDayDialog, PersonDialog, ReopenMonthDialog, TakeBackPaidDialog } from './MonthDialogs';
import { closedText, daysOfText, leaveLeftText, MONTH_STATUS, OPEN_KIND, openLink, openText, PEOPLE_EXPORT } from './month-text';

const HEADER = { crumbs: [{ label: 'HR', to: '/hr' }, { label: 'Month close' }], title: 'Month close' };

/** What still has to be settled in a month, closing it, and what stands in a closed one. */
export function MonthClosePage() {
  const settings = useHrSettings();
  const closes = useClosesMonths();
  if (closes) return <Months />;
  return (
    <>
      <PageHeader {...HEADER} />
      <Loaded query={settings}>
        {() => <EmptyState icon="lock" title="Month close is not switched on" body="Once it is switched on for your company, you settle the days of a month here and close it before pay." action={<ButtonLink to="/hr/attendance">Open attendance</ButtonLink>} />}
      </Loaded>
    </>
  );
}

function Months() {
  const months = useClosingMonths();
  const [chosen, setChosen] = useParam('month');
  const [person, setPerson] = useState<'CLOSE' | 'REOPEN' | null>(null);
  return (
    <>
      <PageHeader
        {...HEADER}
        subtitle="Settle what is open, then close the month. Nothing changes its days any more, until you open it again."
        actions={Boolean(months.data?.length) && (
          <>
            <Button look="secondary" onClick={() => setPerson('REOPEN')}>Open one person again</Button>
            <Button look="secondary" icon="people" onClick={() => setPerson('CLOSE')}>Close one person</Button>
          </>
        )}
      />
      <NotUpToDate query={months} />
      <Loaded query={months}>
        {(list) => {
          if (list.length === 0) return <EmptyState icon="calendar" title="No first month is set" body="Choose the first month that is closed here. The days before it stay as they are." action={<ButtonLink to="/hr/settings/company">Open the company settings</ButtonLink>} />;
          // The oldest one that is open is the next to be closed.
          const month = list.find((one) => one.month === chosen) ?? [...list].reverse().find(({ status }) => status === 'OPEN') ?? list[0];
          return (
            <>
              <SelectField label="Month" value={month.month} onChange={setChosen} options={list.map((one) => ({ value: one.month, label: `${formatMonth(one.month)}: ${{ OPEN: 'open', LOCKED: 'closed', PAID: 'closed and paid' }[one.status]}` }))} className="w-full sm:w-[340px]" />
              <MonthView key={month.month} month={month} onAsk={() => setChosen(month.month)} />
            </>
          );
        }}
      </Loaded>
      {person && <PersonDialog reopens={person === 'REOPEN'} onClose={() => setPerson(null)} />}
    </>
  );
}

/** `onAsk`: keeps the month in the address, so a window stays open when the list is read again. */
function MonthView({ month, onAsk }: { month: ClosingMonth; onAsk: () => void }) {
  const [asking, setAsked] = useState<'LOCK' | 'REOPEN' | 'PAID_DAY' | null>(null);
  const setAsking = (next: typeof asking) => { if (next) onAsk(); setAsked(next); };
  const [shop, setShop] = useParam('shop', ALL_SHOPS);
  const shops = useHrShops();
  const isOpen = month.status === 'OPEN';
  return (
    <>
      <Card>
        <CardTitle
          action={isOpen
            ? !month.whyNotLock && <Button size="small" icon="lock" onClick={() => setAsking('LOCK')}>Close the month</Button>
            : canChangePaidDays(month) ? <Button look="secondary" size="small" onClick={() => setAsking('PAID_DAY')}>Change a paid day</Button> : !month.whyNotReopen && <Button look="secondary" size="small" onClick={() => setAsking('REOPEN')}>Open it again</Button>}
        >
          <span className="flex flex-wrap items-center gap-3">{formatMonth(month.month)}<Badge status={MONTH_STATUS[month.status]} /></span>
        </CardTitle>
        <div className="hr-sub flex flex-col gap-3 border-t border-hr-pressed px-4 py-3">
          <p>{isOpen ? 'Its days can still change.' : closedText(month)}{isOpen && month.closedAlone > 0 ? ` ${month.closedAlone === 1 ? '1 person was' : `${month.closedAlone} people were`} closed alone.` : ''}</p>
          {isOpen && month.whyNotLock && <Note icon="lock">{month.whyNotLock.text}</Note>}
          {!isOpen && month.whyNotReopen && <Note icon="lock">{month.whyNotReopen.text}</Note>}
        </div>
      </Card>
      {!isOpen && month.notClosed && <Banner tone="warning" title="Somebody is missing here" message={month.notClosed} />}
      <div className="flex flex-wrap items-center gap-3"><ShopField shops={shops} value={shop} onChange={setShop} /></div>
      {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      {isOpen ? <OpenLines month={month.month} shopId={shopIdOf(shop)} /> : <People month={month} shopId={shopIdOf(shop)} />}
      {asking === 'LOCK' && <LockMonthDialog month={month.month} onClose={() => setAsking(null)} />}
      {asking === 'REOPEN' && <ReopenMonthDialog month={month} onClose={() => setAsking(null)} />}
      {asking === 'PAID_DAY' && <PaidDayDialog month={month.month} onClose={() => setAsking(null)} />}
    </>
  );
}

const OPEN_COLUMNS: Column<OpenLine>[] = [
  { key: 'name', header: 'Name', width: 220, cell: (line) => <PersonCell name={line.name} sub={line.employeeCode} /> },
  { key: 'date', header: 'Day', width: 130, cell: ({ date }) => formatDayShort(date) },
  { key: 'what', header: 'What is open', cell: openText },
  { key: 'go', header: 'Settle it', width: 120, cell: (line) => <TextLink to={openLink(line)} aria-label={`Open: ${line.name}, ${formatDay(line.date)}`}>Open</TextLink> },
];

function OpenLines({ month, shopId }: { month: string; shopId?: string }) {
  const navigate = useNavigate();
  const [inAddress, setKind] = useParam('kind');
  const kind = OPEN_KINDS.find((one) => one === inAddress);
  const list = useOpenLines({ month, kind, shopId }, true);
  return (
    <>
      <NotUpToDate query={list} />
      <Loaded query={list}>
        {({ counts, lines }) => {
          const total = Object.values(counts).reduce((sum, one) => sum + one, 0);
          if (total === 0) return <Banner tone="success" title="Nothing is open" message={shopId ? 'In this shop. Look at all shops before you close the month.' : month >= companyToday().slice(0, 7) ? 'Of the days until today. The rest of the month is still to come.' : 'Every day of the month is settled.'} />;
          return (
            <>
              <FilterChips<OpenKind | 'all'>
                label="Kind"
                value={kind ?? 'all'}
                onChange={(next) => setKind(next === 'all' ? null : next)}
                options={[{ value: 'all', label: 'All', count: total }, ...OPEN_KINDS.filter((one) => counts[one]).map((value) => ({ value, label: OPEN_KIND[value].many, count: counts[value] }))]}
              />
              {lines.length === 0 ? <EmptyState icon="check-circle" title="Nothing of this is open" body="Choose another kind." action={<Button look="secondary" size="small" onClick={() => setKind(null)}>Show everything</Button>} /> : (
                <DataTable caption={`What is open in ${formatMonth(month)}`} columns={OPEN_COLUMNS} rows={lines} rowKey={(line) => `${line.employeeId} ${line.date} ${line.code} ${line.requestId}`} onOpen={(line) => navigate(openLink(line))}>
                  <ListFoot list={list} text={`${lines.length} shown`} />
                </DataTable>
              )}
            </>
          );
        }}
      </Loaded>
    </>
  );
}

const canChangePaidDays = ({ canChangePaidDays: can, status }: ClosingMonth) => can ?? status === 'PAID';

function People({ month, shopId }: { month: ClosingMonth; shopId?: string }) {
  const people = useClosedPeople({ month: month.month, shopId }, true);
  const [takingBack, setTakingBack] = useState<{ day: PaidDay; name: string } | null>(null);
  const { exporting, save } = useAttendanceExport();
  const file = (rows: ClosedPerson[]) => ({ name: `month-${month.month}`, from: `${month.month}-01`, to: `${month.month}-${daysInMonth(month.month)}`, shopId, rows: () => rows, columns: PEOPLE_EXPORT });
  const columns: Column<ClosedPerson>[] = [
    { key: 'name', header: 'Name', width: 220, cell: (row) => <PersonCell name={row.name} sub={`${row.shop?.name ?? 'No shop'}${row.closedAlone ? ', closed alone' : ''}`} /> },
    { key: 'days', header: 'Days', cell: daysOfText },
    { key: 'extra', header: 'Extra time', width: 120, cell: ({ sums }) => (sums.extra ? lengthText(sums.extra) : '—') },
    { key: 'leave', header: 'Leave left', width: 200, cell: (row) => leaveLeftText(row) || '—' },
    ...(canChangePaidDays(month) || people.data?.some(({ paidDays }) => paidDays.length > 0) ? [{
      key: 'paid', header: 'Changed since it was paid', width: 260,
      cell: ({ name, paidDays }: ClosedPerson) => (paidDays.length === 0 ? '—' : (
        <ul className="flex flex-col gap-1">
          {paidDays.map((day) => <li key={day.id}>{formatDayShort(day.date)} <Button look="tertiary" size="small" aria-label={`Take back: ${name}, ${formatDay(day.date)}`} onClick={() => setTakingBack({ day, name })}>Take back</Button></li>)}
        </ul>
      )),
    }] : []),
  ];
  return (
    <>
      <NotUpToDate query={people} />
      <Loaded query={people}>
        {(rows) => (rows.length === 0 ? <EmptyState icon="people" title="Nobody was closed here" body="Choose another shop." /> : (
          <>
            <div className="flex justify-end"><Button look="secondary" size="small" icon="download" busy={exporting && 'Exporting'} onClick={() => void save(file(rows))}>Export</Button></div>
            <DataTable caption={`Closed days of ${formatMonth(month.month)}`} columns={columns} rows={rows} rowKey={(row) => row.employeeId} />
          </>
        ))}
      </Loaded>
      {takingBack && <TakeBackPaidDialog {...takingBack} onClose={() => setTakingBack(null)} />}
    </>
  );
}
