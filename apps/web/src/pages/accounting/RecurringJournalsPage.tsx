import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { PageHeader } from '@/components/shared/page-header';
import { QueryErrorLine } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type GlAccount, useGlAccounts } from '@/hooks/accounting/use-accounting-status';
import { useDimensions } from '@/hooks/accounting/use-dimensions';
import { formatAmount, type JournalEntryType, useJournalApprovers } from '@/hooks/accounting/use-journal-entries';
import {
  describeRun,
  FREQUENCY_LABEL,
  RECURRING_STATUS_LABEL,
  type RecurringFrequency,
  type RecurringJournal,
  RUN_STATUS_LABEL,
  useDeleteRecurringJournal,
  useRecurringAction,
  useRecurringJournal,
  useRecurringJournals,
  useRetryRecurringRun,
  useRunRecurringJournals,
  useSaveRecurringJournal,
} from '@/hooks/accounting/use-recurring-journals';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { localDateString } from '@/lib/local-date';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { rowOpenProps } from '@/lib/row-open';
import { day } from './banking-format';
import { ENTRY_TYPES, JournalLinesEditor, lineDraftsFrom, linesProblem, toLineInputs } from './JournalLinesEditor';

const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const caption = 'block text-xs font-medium text-muted-foreground';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const FREQUENCIES = Object.keys(FREQUENCY_LABEL) as RecurringFrequency[];
const MONTH_BASED: RecurringFrequency[] = ['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'];
const RUN_CLASS = { POSTED: 'text-emerald-700 dark:text-emerald-300', PENDING_APPROVAL: 'text-amber-700 dark:text-amber-300', DRAFT: 'text-muted-foreground', FAILED: 'text-destructive' } as const;

/** "Every month, on the last day" */
const describeSchedule = (r: Pick<RecurringJournal, 'frequency' | 'repeatOnLastDay'>) => `${FREQUENCY_LABEL[r.frequency]}${r.repeatOnLastDay && MONTH_BASED.includes(r.frequency) ? ', on the last day' : ''}`;

/**
 * Recurring journals (accounting roadmap 6.6): journals made again on a schedule (rent, provisions, depreciation),
 * posted when each date comes by the nightly job (or on demand), sent to an approver, or left as drafts.
 */
export function RecurringJournalsPage() {
  const canPost = hasPermission(useAuthStore((s) => s.user), 'accounting:post');
  const { data: rows = [], isLoading, isError, error, refetch } = useRecurringJournals();
  const run = useRunRecurringJournals();
  const { confirm, confirmDialog } = useConfirm();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [showing, setShowing] = useState<string | null>(null);

  const onRun = async () => {
    const today = localDateString();
    const due = rows.filter((r) => r.status === 'ACTIVE' && r.nextRunDate && r.nextRunDate.slice(0, 10) <= today);
    const dueTotal = due.reduce((sum, r) => sum + Number(r.amount), 0);
    const ok = await confirm({
      title: 'Make every journal that is due?',
      description: due.length
        ? `${due.length} schedule${due.length === 1 ? ' has' : 's have'} a date due up to ${day(today)}, ${formatAmount(dueTotal)} a time in all. Each is posted, sent to its approver or left as a draft, as it is set up.`
        : `Nothing looks due up to ${day(today)}; any date that has come is made, as each schedule is set up.`,
      confirmLabel: 'Run them',
    });
    if (!ok) return;
    run.mutate(undefined, {
      onSuccess: (summary) => (summary.failed.length ? toast.error(describeRun(summary)) : toast.success(describeRun(summary))),
      onError: (e) => toast.error(getApiErrorMessage(e, 'Could not make what is due')),
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Recurring journals" description="Journals made again on a schedule: rent, provisions, depreciation">
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link to="/accounting/journals">Journal entries</Link>
          </Button>
          {canPost ? (
            <>
              <Button variant="outline" onClick={() => void onRun()} disabled={run.isPending}>
                {run.isPending ? 'Making…' : 'Run what is due'}
              </Button>
              <Button onClick={() => setEditing('new')}>New recurring journal</Button>
            </>
          ) : null}
        </div>
      </PageHeader>

      {confirmDialog}
      {editing ? <RecurringEditorLoader id={editing === 'new' ? null : editing} onDone={() => setEditing(null)} /> : null}

      <section className={section} aria-labelledby="recurring-heading">
        <div>
          <h2 id="recurring-heading" className="font-semibold">
            Schedules
          </h2>
          <p className="text-xs text-muted-foreground">
            Each date is made every night: posted, sent to its approver when it reaches the approval threshold, or left as a draft. A date that cannot be made (a locked period, a frozen account, over a budget set to stop) is recorded with the reason and can be tried again.
          </p>
        </div>
        {isError ? (
          <FormErrorBanner message={getApiErrorMessage(error, 'Could not load the recurring journals. Set up the books first.')} onRetry={() => void refetch()} />
        ) : isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[60rem] text-sm" data-testid="recurring-table">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className={th}>Name</th>
                  <th className={th}>Schedule</th>
                  <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Amount</th>
                  <th className={th}>Next</th>
                  <th className={th}>Last made</th>
                  <th className={th}>Status</th>
                  <th className={th} />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <RecurringRow key={r.id} row={r} canPost={canPost} showing={showing === r.id} onShow={() => setShowing(showing === r.id ? null : r.id)} onEdit={() => setEditing(r.id)} />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState compact title="No recurring journals yet." />
        )}
        {showing ? <RunHistory id={showing} canPost={canPost} /> : null}
      </section>
    </div>
  );
}

function RecurringRow({ row: r, canPost, showing, onShow, onEdit }: { row: RecurringJournal; canPost: boolean; showing: boolean; onShow: () => void; onEdit: () => void }) {
  const act = useRecurringAction();
  const remove = useDeleteRecurringJournal();
  const { confirm, confirmDialog } = useConfirm();
  const failed = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));
  const onDelete = async () => {
    if (!(await confirm({ title: `Delete ${r.name}?`, description: 'The schedule goes; nothing has been made from it yet.', confirmLabel: 'Delete', variant: 'destructive' }))) return;
    void remove.mutateAsync(r.id).then(() => toast.success(`${r.name} deleted`), failed('Could not delete it'));
  };
  const doAction = (action: 'pause' | 'resume' | 'end', message: string) => act.mutate({ id: r.id, action }, { onSuccess: () => toast.success(message), onError: failed(`Could not ${action} it`) });
  return (
    <tr className={cn('border-b border-border/60 align-top last:border-0', r.status === 'ENDED' && 'text-muted-foreground')} {...rowOpenProps(onShow)}>
      <td className={cn(td, 'font-medium')}>
        {r.name}
        <p className="text-xs font-normal text-muted-foreground">{r.postAutomatically ? 'Posted automatically' : 'Made as drafts'}</p>
      </td>
      <td className={td}>
        {describeSchedule(r)}
        <p className="text-xs text-muted-foreground">
          From {day(r.startDate)}
          {r.endDate ? ` to ${day(r.endDate)}` : ''}
        </p>
      </td>
      <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(r.amount)}</td>
      <td className={td}>{r.nextRunDate ? day(r.nextRunDate) : '—'}</td>
      <td className={cn(td, 'text-xs')}>
        {r.lastRun ? (
          <>
            <span className={RUN_CLASS[r.lastRun.status]}>{RUN_STATUS_LABEL[r.lastRun.status]}</span> on {day(r.lastRun.date)}
            {r.lastRun.note ? <p className="text-muted-foreground">{r.lastRun.note}</p> : null}
          </>
        ) : (
          '—'
        )}
      </td>
      <td className={td}>{RECURRING_STATUS_LABEL[r.status]}</td>
      <td className={cn(td, 'text-right')}>
        <div className="flex flex-wrap justify-end gap-1">
          <Button size="sm" variant="ghost" onClick={onShow}>
            {showing ? 'Hide history' : 'History'}
          </Button>
          {canPost ? (
            <>
              <Button aria-label={`Edit ${r.name}`} size="sm" variant="ghost" onClick={onEdit}>
                Edit
              </Button>
              {r.status === 'ACTIVE' ? (
                <Button aria-label={`Pause ${r.name}`} size="sm" variant="ghost" disabled={act.isPending} onClick={() => doAction('pause', `${r.name} paused`)}>
                  Pause
                </Button>
              ) : null}
              {r.status === 'PAUSED' ? (
                <Button aria-label={`Resume ${r.name}`} size="sm" variant="ghost" disabled={act.isPending} onClick={() => doAction('resume', `${r.name} resumed from the next date to come`)}>
                  Resume
                </Button>
              ) : null}
              {r.status !== 'ENDED' ? (
                <Button aria-label={`End ${r.name}`} size="sm" variant="ghost" disabled={act.isPending} onClick={() => doAction('end', `${r.name} ended`)}>
                  End
                </Button>
              ) : null}
              {!r.lastRun ? (
                <Button aria-label={`Delete ${r.name}`} size="sm" variant="ghost" disabled={remove.isPending} onClick={() => void onDelete()}>
                  Delete
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
        {confirmDialog}
      </td>
    </tr>
  );
}

/** What each date made: the journal, or why it failed (with a retry). */
function RunHistory({ id, canPost }: { id: string; canPost: boolean }) {
  const navigate = useNavigate();
  const { data, isLoading, isError, error, refetch } = useRecurringJournal(id);
  const retry = useRetryRecurringRun();
  if (isError) return <QueryErrorLine error={error} what="history" onRetry={() => void refetch()} />;
  if (isLoading || !data) return <p className="text-sm text-muted-foreground">Loading the history…</p>;
  return (
    <div className="space-y-2 rounded-lg border border-border/60 p-3" data-testid="recurring-history">
      <p className="text-sm font-medium">
        {data.name}: {data.upcoming.length ? `next ${data.upcoming.map((d) => day(d)).join(', ')}` : 'nothing more to make'}
      </p>
      {data.runs.length ? (
        <table className="w-full text-xs">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className={th}>Date</th>
              <th className={th}>What happened</th>
              <th className={th}>Journal</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {data.runs.map((run) => (
              <tr key={run.id} className="border-t border-border/60 align-top" {...rowOpenProps(Boolean(run.journalEntryId && run.journal) && (() => navigate(`/accounting/journals/${run.journalEntryId}`)))}>
                <td className={cn(td, 'whitespace-nowrap')}>{day(run.date)}</td>
                <td className={td}>
                  <span className={RUN_CLASS[run.status]}>{RUN_STATUS_LABEL[run.status]}</span>
                  {run.note ? <p className="text-muted-foreground">{run.note}</p> : null}
                </td>
                <td className={td}>
                  {run.journalEntryId && run.journal ? (
                    <Link className="text-primary hover:underline" to={`/accounting/journals/${run.journalEntryId}`}>
                      {run.journal.entryNumber}
                    </Link>
                  ) : (
                    '—'
                  )}
                </td>
                <td className={cn(td, 'text-right')}>
                  {canPost && run.status === 'FAILED' ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={retry.isPending}
                      onClick={() =>
                        retry.mutate(run.id, {
                          onSuccess: (summary) => (summary.failed.length ? toast.error(describeRun(summary)) : toast.success(describeRun(summary))),
                          onError: (e) => toast.error(getApiErrorMessage(e, 'Could not try it again')),
                        })
                      }
                    >
                      Try again
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-xs text-muted-foreground">Nothing made yet.</p>
      )}
    </div>
  );
}

function RecurringEditorLoader({ id, onDone }: { id: string | null; onDone: () => void }) {
  const { data, isLoading, isError, error, refetch } = useRecurringJournal(id);
  const accountsQuery = useGlAccounts();
  const accounts = accountsQuery.data;
  if (id && isError) return <FormErrorBanner message={getApiErrorMessage(error, 'Could not load the recurring journal.')} onRetry={() => void refetch()} />;
  if (accountsQuery.isError) return <FormErrorBanner message={getApiErrorMessage(accountsQuery.error, 'Could not load the chart of accounts.')} onRetry={() => void accountsQuery.refetch()} />;
  if ((id && (isLoading || !data)) || !accounts) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return <RecurringEditor key={id ?? 'new'} row={id ? (data ?? null) : null} accounts={accounts} onDone={onDone} />;
}

function RecurringEditor({ row, accounts, onDone }: { row: RecurringJournal | null; accounts: GlAccount[]; onDone: () => void }) {
  const save = useSaveRecurringJournal();
  const { data: approvers } = useJournalApprovers(true);
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const [name, setName] = useState(row?.name ?? '');
  const [entryType, setEntryType] = useState<JournalEntryType>(row?.entryType ?? 'JOURNAL');
  const [frequency, setFrequency] = useState<RecurringFrequency>(row?.frequency ?? 'MONTHLY');
  const [startDate, setStartDate] = useState(row?.startDate ?? '');
  const [endDate, setEndDate] = useState(row?.endDate ?? '');
  const [repeatOnLastDay, setRepeatOnLastDay] = useState(row?.repeatOnLastDay ?? false);
  const [postAutomatically, setPostAutomatically] = useState(row?.postAutomatically ?? true);
  const [approverId, setApproverId] = useState(row?.approverId ?? '');
  const [reference, setReference] = useState(row?.reference ?? '');
  const [remarks, setRemarks] = useState(row?.remarks ?? '');
  const [lines, setLines] = useState(() => lineDraftsFrom(row?.lines));
  const { data: dimensions } = useDimensions();

  const problem = !name.trim() ? 'Give it a name.' : !startDate ? 'Choose the first date.' : endDate && endDate < startDate ? 'The end date is before the first date.' : linesProblem(lines, byId, dimensions);

  const onSave = () =>
    save.mutate(
      {
        id: row?.id,
        input: {
          name: name.trim(),
          entryType,
          reference: reference.trim() || undefined,
          remarks: remarks.trim() || undefined,
          frequency,
          startDate,
          endDate: endDate || null,
          repeatOnLastDay: MONTH_BASED.includes(frequency) && repeatOnLastDay,
          postAutomatically,
          approverId: postAutomatically && approverId ? approverId : null,
          lines: toLineInputs(lines, byId),
        },
      },
      {
        onSuccess: (saved) => {
          toast.success(saved.nextRunDate ? `${saved.name} saved: next made on ${day(saved.nextRunDate)}` : `${saved.name} saved`);
          onDone();
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not save the recurring journal')),
      },
    );

  return (
    <section className={section} aria-label={row ? `Edit ${row.name}` : 'New recurring journal'} data-testid="recurring-editor">
      <h2 className="font-semibold">{row ? `Edit ${row.name}` : 'New recurring journal'}</h2>
      <div className="m-fields grid gap-3 sm:grid-cols-4">
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className={caption}>Name</span>
          <Input aria-label="Recurring journal name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Type</span>
          <ChoiceSelect
            aria-label="Journal type"
            value={entryType}
            onValueChange={(next) => setEntryType(next as JournalEntryType)}
            options={ENTRY_TYPES.filter((t) => t.value !== 'OPENING')}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Reference (optional)</span>
          <Input aria-label="Recurring journal reference" value={reference} maxLength={100} onChange={(e) => setReference(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>How often</span>
          <ChoiceSelect
            aria-label="How often"
            value={frequency}
            onValueChange={(next) => setFrequency(next as RecurringFrequency)}
            options={FREQUENCIES.map((f) => ({ value: f, label: FREQUENCY_LABEL[f] }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>First date</span>
          <Input aria-label="First date" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Last date (optional)</span>
          <Input aria-label="Last date" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Remarks on each journal</span>
          <Input aria-label="Recurring journal remarks" value={remarks} maxLength={1000} placeholder={name || 'The name'} onChange={(e) => setRemarks(e.target.value)} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        {MONTH_BASED.includes(frequency) ? (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={repeatOnLastDay} onChange={(e) => setRepeatOnLastDay(e.target.checked)} />
            Always on the last day of the month
          </label>
        ) : null}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={postAutomatically} onChange={(e) => setPostAutomatically(e.target.checked)} />
          Post each journal as it is made
        </label>
        {postAutomatically ? (
          <label className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">Approver, at or above the approval threshold</span>
            <ChoiceSelect
              aria-label="Approver"
              className="w-72"
              emptyLabel="None: leave those as drafts"
              value={approverId}
              onValueChange={setApproverId}
              options={(approvers ?? []).map((a) => ({ value: a.id, label: a.name }))}
            />
          </label>
        ) : null}
      </div>
      <JournalLinesEditor lines={lines} onChange={setLines} accounts={accounts} />
      {problem ? (
        <p className="text-sm text-muted-foreground" data-testid="recurring-problem">
          {problem}
        </p>
      ) : null}
      <div className="m-sticky-actions flex gap-2">
        <Button onClick={onSave} disabled={problem !== null || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </section>
  );
}

export default RecurringJournalsPage;
