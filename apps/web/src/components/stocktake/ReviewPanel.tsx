import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Amount } from '@/components/shared/amount';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { SearchInput } from '@/components/shared/search-input';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useModuleUsable } from '@/hooks/use-module-config';
import { useSerialSaves } from '@/hooks/use-serial-saves';
import { useCountAction, useSaveLine } from '@/hooks/use-stocktakes';
import { getApiErrorMessage } from '@/lib/api-error';
import { fieldSize, fieldSurface } from '@/lib/field-styles';
import { difference, matchesSearch, reasonLabel, REASONS, totals, type CountDetail, type CountLine } from '@/lib/stocktake';
import { cn } from '@/lib/cn';
import { CountFlagBadge } from './CountBadges';
import { SerialLine, serialQuestion } from './CountingPanel';
import { LineList, ProductName } from './LineList';

/**
 * A count that has left counting: system, counted, difference and value. Its approver gives a reason for every line
 * that differs and approves (which posts), or sends lines back.
 */
export function ReviewPanel({ count, canDecide, canPost }: { count: CountDetail; canDecide: boolean; canPost: boolean }) {
  const action = useCountAction(count.id);
  const save = useSaveLine(count.id);
  const serialsOn = useModuleUsable()('serials');
  const serials = useSerialSaves(
    (itemId, serialNumbers) => save.mutateAsync({ itemId, patch: { serialNumbers } }),
    (error) => toast.error(getApiErrorMessage(error, 'Could not save the serials')),
  );
  const [search, setSearch] = useState('');
  const [onlyDifferences, setOnlyDifferences] = useState(true);
  const [reasons, setReasons] = useState<Record<string, { reason: string; note: string }>>({});
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [sendingBack, setSendingBack] = useState(false);
  const [approving, setApproving] = useState(false);
  const [why, setWhy] = useState('');

  const sum = totals(count.items);
  const differing = count.items.filter((l) => difference(l) !== null && difference(l) !== 0);
  const missing = differing.filter((l) => !reasons[l.id]?.reason).length;
  const lines = useMemo(
    () => count.items.filter((l) => matchesSearch(l, search) && (!onlyDifferences || difference(l) !== 0)),
    [count.items, search, onlyDifferences],
  );
  const decided = count.status === 'POSTED' || count.status === 'CANCELLED';

  function run(body: Parameters<typeof action.mutate>[0], done: string, failed: string) {
    action.mutate(body, {
      onSuccess: () => {
        toast.success(done);
        setChosen(new Set());
      },
      onError: (error) => toast.error(getApiErrorMessage(error, failed)),
      onSettled: () => {
        setApproving(false);
        setSendingBack(false);
      },
    });
  }

  const giveAll = (reason: string) => {
    if (!reason) return;
    setReasons((current) => {
      const next = { ...current };
      for (const line of differing) if (!next[line.id]?.reason) next[line.id] = { reason, note: next[line.id]?.note ?? '' };
      return next;
    });
  };

  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-3 gap-2 text-center">
        <Total label="Matched" value={sum.matched} />
        <Total label="Short" value={sum.short} money={sum.shortValue} tone="text-rose-700 dark:text-rose-400" />
        <Total label="Over" value={sum.over} money={sum.overValue} tone="text-emerald-700 dark:text-emerald-400" />
      </dl>
      {sum.uncounted ? <p className="text-sm text-amber-700 dark:text-amber-400">{sum.uncounted} line{sum.uncounted === 1 ? ' was' : 's were'} never counted.</p> : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchInput value={search} onChange={setSearch} placeholder="Find a product…" className="sm:flex-1" />
        <Button variant="outline" size="sm" aria-pressed={!onlyDifferences} onClick={() => setOnlyDifferences((v) => !v)}>
          {onlyDifferences ? `Show all ${count.items.length} lines` : 'Show differences only'}
        </Button>
      </div>
      {canDecide && differing.length > 1 ? (
        <label className="flex flex-col gap-1 text-sm sm:flex-row sm:items-center sm:gap-2">
          <span>Reason for every line without one</span>
          <select className={cn(fieldSurface, fieldSize, 'sm:w-56')} value="" onChange={(e) => giveAll(e.target.value)}>
            <option value="">Choose…</option>
            {REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </label>
      ) : null}

      <LineList lines={lines} empty={search ? 'No line matches.' : 'Every line matches the system.'}>
        {(line) => (
          <ReviewRow
            line={line}
            count={count}
            canDecide={canDecide}
            picked={chosen.has(line.id)}
            onPick={(on) => setChosen((current) => { const next = new Set(current); if (on) next.add(line.id); else next.delete(line.id); return next; })}
            value={reasons[line.id]}
            onReason={(value) => setReasons((current) => ({ ...current, [line.id]: value }))}
            serial={serialsOn && count.status === 'APPROVED' && serialQuestion(line) ? (
              <SerialLine line={line} shopId={count.shopId} need={serialQuestion(line)!} saves={serials} />
            ) : null}
          />
        )}
      </LineList>

      {canDecide ? (
        /* The right padding keeps the buttons clear of the floating help button. */
        <div className="m-sticky-actions sticky bottom-0 -mx-1 flex flex-wrap items-center justify-end gap-2 border-t bg-background py-2 pl-1 pr-16 sm:pr-40">
          {missing ? <p className="w-full text-xs text-muted-foreground max-md:min-h-0! max-md:basis-full! sm:mr-auto sm:w-auto sm:text-sm">{missing} differing line{missing === 1 ? ' needs' : 's need'} a reason.</p> : null}
          <Button variant="outline" disabled={action.isPending} onClick={() => { setWhy(''); setSendingBack(true); }}>
            {chosen.size ? `Recount ${chosen.size} line${chosen.size === 1 ? '' : 's'}` : 'Send back'}
          </Button>
          <Button disabled={action.isPending || missing > 0} onClick={() => setApproving(true)}>Approve and post</Button>
        </div>
      ) : null}
      {count.status === 'APPROVED' ? <p className="text-sm text-muted-foreground">Approved and not yet posted: only the serials can still be corrected.</p> : null}
      {canPost && count.status === 'APPROVED' ? (
        <div className="flex justify-end">
          <Button disabled={action.isPending} onClick={() => void serials.flush().then((saved) => saved && run({ action: 'post' }, 'Posted. Stock is updated.', 'Could not post the count'))}>Post to stock</Button>
        </div>
      ) : null}
      {count.status === 'PENDING_APPROVAL' && !canDecide ? <p className="text-sm text-muted-foreground">Waiting for the approver. Stock does not change until the count is approved.</p> : null}
      {decided ? <p className="text-sm text-muted-foreground">{count.status === 'POSTED' ? 'Posted and locked. To correct a mistake, start a spot count.' : 'Cancelled: stock was not changed.'}</p> : null}

      <ConfirmDialog
        open={approving}
        onOpenChange={setApproving}
        title={`Approve and post ${count.sessionNumber}?`}
        description={`${sum.short} short and ${sum.over} over will be adjusted in stock. A posted count cannot be reopened.`}
        confirmLabel="Approve and post"
        loading={action.isPending}
        onConfirm={() =>
          run(
            { action: 'approve', body: { reasons: differing.map((l) => ({ itemId: l.id, reason: reasons[l.id]!.reason, ...(reasons[l.id]!.note.trim() ? { note: reasons[l.id]!.note.trim() } : {}) })) } },
            'Approved and posted. Stock is updated.',
            'Could not approve the count',
          )
        }
      />
      <ConfirmDialog
        open={sendingBack}
        onOpenChange={setSendingBack}
        title={chosen.size ? `Send ${chosen.size} line${chosen.size === 1 ? '' : 's'} back to be counted again` : 'Send the count back'}
        description={
          <div className="space-y-2">
            <p>{chosen.size ? 'Only these lines can be changed. The figures so far are kept.' : 'The counter can correct any line and send it again.'}</p>
            <Input aria-label="Why it is sent back" placeholder="Why?" value={why} onChange={(e) => setWhy(e.target.value)} />
          </div>
        }
        confirmLabel="Send back"
        loading={action.isPending}
        onConfirm={() => {
          if (!why.trim()) {
            toast.error('Say why the count is sent back');
            return;
          }
          run(chosen.size ? { action: 'recount', body: { itemIds: [...chosen], reason: why.trim() } } : { action: 'reject', body: { reason: why.trim() } }, 'Sent back', 'Could not send the count back');
        }}
      />
    </div>
  );
}

function Total({ label, value, money, tone }: { label: string; value: number; money?: number; tone?: string }) {
  return (
    <div className="rounded-lg border bg-card p-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn('text-lg font-semibold tabular-nums', tone)}>{value}</dd>
      {money ? <dd className="text-xs text-muted-foreground"><Amount value={money} /></dd> : null}
    </div>
  );
}

function ReviewRow({ line, count, canDecide, picked, onPick, value, onReason, serial }: {
  line: CountLine;
  count: CountDetail;
  canDecide: boolean;
  picked: boolean;
  onPick: (on: boolean) => void;
  value?: { reason: string; note: string };
  onReason: (value: { reason: string; note: string }) => void;
  serial: React.ReactNode;
}) {
  const diff = difference(line);
  const name = line.product?.description ?? line.productId;
  const earlier = count.history.filter((h) => h.productId === line.productId);
  return (
    <div className="space-y-2">
      <div className="flex items-start gap-3">
        {canDecide ? (
          <label className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center">
            <input type="checkbox" className="h-4 w-4" checked={picked} onChange={(e) => onPick(e.target.checked)} aria-label={`Recount ${name}`} />
          </label>
        ) : null}
        <div className="min-w-0 flex-1"><ProductName line={line} /></div>
        {line.flag && diff !== 0 ? <CountFlagBadge flag={line.flag} /> : null}
      </div>
      <dl className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 text-sm tabular-nums">
        <Figure label="System" value={line.expectedQty === null ? '—' : Number(line.expectedQty)} />
        <Figure label="Counted" value={line.countedAt ? Number(line.countedQty) : '—'} />
        <Figure label="Difference" value={diff === null ? '—' : diff > 0 ? `+${diff}` : diff} tone={diff ? (diff < 0 ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400') : ''} />
        <Figure label="Value" value={diff && line.unitCost !== null && line.unitCost !== undefined ? <Amount value={diff * Number(line.unitCost)} signed /> : '—'} />
      </dl>
      {line.varianceReason || line.notes ? <p className="text-xs text-muted-foreground">Counter: {[line.varianceReason, line.notes].filter(Boolean).join(' · ')}</p> : null}
      {line.approvalReason && count.status !== 'PENDING_APPROVAL' ? <p className="text-xs text-muted-foreground">Reason: {reasonLabel(line.approvalReason)}{line.approvalNote ? ` · ${line.approvalNote}` : ''}</p> : null}
      {earlier.length ? <p className="text-xs text-muted-foreground">Counted before: {earlier.map((h) => Number(h.countedQty)).join(', ')}</p> : null}
      {canDecide && diff ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <select className={cn(fieldSurface, fieldSize)} aria-label={`Reason for ${name}`} value={value?.reason ?? ''} onChange={(e) => onReason({ reason: e.target.value, note: value?.note ?? '' })}>
            <option value="">Choose a reason…</option>
            {REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
          <Input aria-label={`Note for ${name}`} placeholder="Note (optional)" value={value?.note ?? ''} onChange={(e) => onReason({ reason: value?.reason ?? '', note: e.target.value })} />
        </div>
      ) : null}
      {serial}
    </div>
  );
}

function Figure({ label, value, tone }: { label: string; value: React.ReactNode; tone?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className={cn('whitespace-nowrap font-medium', tone)}>{value}</dd>
    </div>
  );
}
