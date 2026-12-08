import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAccountingStatus, useGlAccounts } from '@/hooks/accounting/use-accounting-status';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import {
  describeEntry,
  downloadShareBalanceCsv,
  downloadShareLedgerCsv,
  SHARE_CLASS_LABEL,
  type ShareClass,
  type ShareEntry,
  type ShareEntryKind,
  type Shareholder,
  SHAREHOLDER_KIND_LABEL,
  type ShareholderKind,
  type ShareType,
  useDeleteShareholder,
  useDeleteShareType,
  useRecordShareEntry,
  useReverseShareEntry,
  useSaveShareholder,
  useSaveShareType,
  useShareBalance,
  useShareholders,
  useShareLedger,
  useShareTypes,
} from '@/hooks/accounting/use-share-register';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { localDateString } from '@/lib/local-date';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { day } from './banking-format';
import { journalSelectClass } from './JournalLinesEditor';

const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const caption = 'block text-xs font-medium text-muted-foreground';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const count = (n: number) => n.toLocaleString('en-IN');
const failed = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));

/**
 * The share register (accounting roadmap 7.3): who holds the company's shares, and every issue, transfer and buy-back
 * that got them there. Entries are never edited or deleted, only reversed by another entry.
 */
export function ShareRegisterPage() {
  const user = useAuthStore((s) => s.user);
  const canChange = hasPermission(user, 'accounting:close');
  const canReport = hasPermission(user, 'accounting:report');
  const { data: types = [], isError } = useShareTypes();
  const { data: holders = [] } = useShareholders();
  const [entering, setEntering] = useState(false);

  return (
    <div className="space-y-6">
      <PageHeader title="Share register" description="Shareholders, the shares they hold, and every issue, transfer and buy-back">
        {canChange ? (
          <Button onClick={() => setEntering(true)} disabled={!types.length || !holders.length}>
            New entry
          </Button>
        ) : null}
      </PageHeader>

      {isError ? (
        <p role="alert" className="text-sm text-destructive">
          Could not load the share register.
        </p>
      ) : null}
      {entering ? <EntryForm types={types} holders={holders} onDone={() => setEntering(false)} /> : null}
      <HoldingsSection canReport={canReport} />
      <LedgerSection types={types} holders={holders} canChange={canChange} canReport={canReport} />
      <ShareholdersSection holders={holders} canChange={canChange} />
      <ClassesSection types={types} canChange={canChange} />
    </div>
  );
}

function CsvButton({ run }: { run: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const onClick = async () => {
    setBusy(true);
    try {
      await run();
    } catch (e) {
      failed('Could not download the file')(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button size="sm" variant="outline" onClick={onClick} disabled={busy}>
      {busy ? 'Downloading…' : 'Download CSV'}
    </Button>
  );
}

/** Who holds what at the end of a day, and each class against its authorised shares. */
function HoldingsSection({ canReport }: { canReport: boolean }) {
  const [asOf, setAsOf] = useState('');
  const { data, isLoading } = useShareBalance(asOf || undefined);
  return (
    <section className={section} aria-labelledby="holdings-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="holdings-heading" className="font-semibold">
            Holdings
          </h2>
          <p className="text-xs text-muted-foreground">Worked out from the entries below: {asOf ? `as they stood at the end of ${day(asOf)}` : 'as they stand now'}.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-sm">
            <span className={caption}>As at (blank: now)</span>
            <Input aria-label="Holdings as at" type="date" className="w-40" value={asOf} max={localDateString()} onChange={(e) => setAsOf(e.target.value)} />
          </label>
          {canReport ? <CsvButton run={() => downloadShareBalanceCsv(asOf || undefined)} /> : null}
        </div>
      </div>
      {isLoading || !data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : data.rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm" data-testid="holdings-table">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Folio</th>
                <th className={th}>Shareholder</th>
                <th className={th}>Class</th>
                <th className={cn(th, 'text-right')}>Shares</th>
                <th className={cn(th, 'text-right')}>Face value</th>
                <th className={cn(th, 'text-right')}>Of the class</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={`${r.shareholder.id}:${r.shareType.id}`} className="border-b border-border/60 last:border-0">
                  <td className={td}>{r.shareholder.folioNumber}</td>
                  <td className={cn(td, 'font-medium')}>{r.shareholder.name}</td>
                  <td className={td}>{r.shareType.name}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{count(r.shares)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(r.faceValue)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{r.percentOfClass}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Nobody holds shares{asOf ? ' on that day' : ' yet'}.</p>
      )}
      {data?.classes.some((c) => c.issued > 0) ? (
        <ul className="space-y-1 text-xs text-muted-foreground" data-testid="class-totals">
          {data.classes
            .filter((c) => c.issued > 0)
            .map((c) => (
              <li key={c.shareType.id}>
                {c.shareType.name}: {count(c.issued)} in issue{c.authorised === null ? '' : ` of ${count(c.authorised)} authorised`}, paid-up {formatAmount(c.paidUp)}, {c.holders} {c.holders === 1 ? 'holder' : 'holders'}
              </li>
            ))}
        </ul>
      ) : null}
    </section>
  );
}

/** The share ledger: every entry, latest first, with a way to reverse one. */
function LedgerSection({ types, holders, canChange, canReport }: { types: ShareType[]; holders: Shareholder[]; canChange: boolean; canReport: boolean }) {
  const [shareholderId, setShareholderId] = useState('');
  const [shareTypeId, setShareTypeId] = useState('');
  const filters = { shareholderId: shareholderId || undefined, shareTypeId: shareTypeId || undefined };
  const { data: rows = [], isLoading } = useShareLedger(filters);
  const [reversing, setReversing] = useState<string | null>(null);
  return (
    <section className={section} aria-labelledby="ledger-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="ledger-heading" className="font-semibold">
            Share ledger
          </h2>
          <p className="text-xs text-muted-foreground">Entries are never edited or deleted. A wrong one is reversed by an entry going the other way, dated the same day.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-sm">
            <span className={caption}>Shareholder</span>
            <select aria-label="Ledger shareholder" className={cn(journalSelectClass, 'w-48')} value={shareholderId} onChange={(e) => setShareholderId(e.target.value)}>
              <option value="">Everyone</option>
              {holders.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name} ({h.folioNumber})
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Class</span>
            <select aria-label="Ledger class" className={cn(journalSelectClass, 'w-40')} value={shareTypeId} onChange={(e) => setShareTypeId(e.target.value)}>
              <option value="">Every class</option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          {canReport ? <CsvButton run={() => downloadShareLedgerCsv(filters)} /> : null}
        </div>
      </div>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[56rem] text-sm" data-testid="ledger-table">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Entry</th>
                <th className={th}>Date</th>
                <th className={th}>What</th>
                <th className={cn(th, 'text-right')}>Price</th>
                <th className={cn(th, 'text-right')}>Amount</th>
                <th className={th}>Certificate</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <LedgerRow key={e.id} entry={e} canChange={canChange} reversing={reversing === e.id} onReverse={(open) => setReversing(open ? e.id : null)} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No entries{shareholderId || shareTypeId ? ' for that choice' : ' yet'}.</p>
      )}
    </section>
  );
}

function LedgerRow({ entry: e, canChange, reversing, onReverse }: { entry: ShareEntry; canChange: boolean; reversing: boolean; onReverse: (open: boolean) => void }) {
  const reverse = useReverseShareEntry();
  const [reason, setReason] = useState('');
  const undone = Boolean(e.reversedBy);
  // A reversal's remarks begin by naming the entry it undoes, which the line above already says.
  const note = (e.remarks ?? '').replace(/^Reversal of entry \d+: /, '');
  const onConfirm = () =>
    reverse.mutate(
      { id: e.id, reason: reason.trim() },
      {
        onSuccess: (made) => {
          toast.success(`Entry ${e.entryNumber} reversed by entry ${made.entryNumber}`);
          onReverse(false);
        },
        onError: failed('Could not reverse the entry'),
      },
    );
  return (
    <tr className={cn('border-b border-border/60 align-top last:border-0', (undone || e.reverses) && 'text-muted-foreground')}>
      <td className={cn(td, 'tabular-nums')}>{e.entryNumber}</td>
      <td className={cn(td, 'whitespace-nowrap')}>{day(e.date)}</td>
      <td className={td}>
        {describeEntry(e)}
        <p className="text-xs text-muted-foreground">
          {[e.posted ? 'Posted to the books' : '', undone ? `Reversed by entry ${e.reversedBy!.entryNumber}` : '', note].filter(Boolean).join(' · ')}
        </p>
      </td>
      <td className={cn(td, 'text-right tabular-nums')}>{e.pricePerShare === null ? '—' : formatAmount(e.pricePerShare)}</td>
      <td className={cn(td, 'text-right tabular-nums')}>{e.amount === null ? '—' : formatAmount(e.amount)}</td>
      <td className={cn(td, 'text-xs')}>
        {e.certificateNumber ?? (e.distinctiveFrom === null ? '—' : '')}
        {e.distinctiveFrom === null ? null : <p className="text-muted-foreground">Nos. {e.distinctiveFrom} to {e.distinctiveTo}</p>}
      </td>
      <td className={cn(td, 'text-right')}>
        {canChange && !undone && !e.reverses && !reversing ? (
          <Button aria-label={`Reverse entry ${e.entryNumber}`} size="sm" variant="ghost" onClick={() => onReverse(true)}>
            Reverse
          </Button>
        ) : null}
        {reversing ? (
          <div className="flex flex-wrap justify-end gap-1" data-testid="reverse-form">
            <Input aria-label="Why the entry is reversed" className="h-8 w-52 text-xs" placeholder="Why it is reversed" maxLength={400} value={reason} onChange={(ev) => setReason(ev.target.value)} />
            <Button size="sm" variant="destructive" disabled={!reason.trim() || reverse.isPending} onClick={onConfirm}>
              Reverse entry {e.entryNumber}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onReverse(false)}>
              Leave it
            </Button>
          </div>
        ) : null}
      </td>
    </tr>
  );
}

const KINDS: { value: ShareEntryKind; label: string }[] = [
  { value: 'ISSUE', label: 'Issue: new shares to a shareholder' },
  { value: 'TRANSFER', label: 'Transfer: from one shareholder to another' },
  { value: 'BUYBACK', label: 'Buy-back: the company takes shares back' },
];

function EntryForm({ types, holders, onDone }: { types: ShareType[]; holders: Shareholder[]; onDone: () => void }) {
  const record = useRecordShareEntry();
  const { data: status } = useAccountingStatus();
  const { data: accounts = [] } = useGlAccounts();
  const today = localDateString();
  const [kind, setKind] = useState<ShareEntryKind>('ISSUE');
  const [transferDate, setTransferDate] = useState(today);
  const [shareTypeId, setShareTypeId] = useState('');
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [shares, setShares] = useState('');
  const [price, setPrice] = useState('');
  const [certificateNumber, setCertificateNumber] = useState('');
  const [distinctiveFrom, setDistinctiveFrom] = useState('');
  const [distinctiveTo, setDistinctiveTo] = useState('');
  const [remarks, setRemarks] = useState('');
  const [post, setPost] = useState(false);
  const [accountId, setAccountId] = useState('');
  const [premiumAccountId, setPremiumAccountId] = useState('');

  const type = types.find((t) => t.id === shareTypeId);
  const needsFrom = kind !== 'ISSUE';
  const needsTo = kind !== 'BUYBACK';
  const n = Number(shares);
  const whole = Number.isInteger(n) && n > 0;
  const amount = whole && price !== '' ? n * Number(price) : null;
  const face = type ? Number(type.faceValue) : 0;
  const posting = kind === 'ISSUE' && post && status?.books === 'ACTIVE';
  const premium = posting && amount !== null && type ? amount - n * face : 0;
  const holds = (h: Shareholder) => h.holdings.find((x) => x.shareTypeId === shareTypeId)?.shares ?? 0;
  const moneyAccounts = accounts.filter((a) => !a.isGroup && a.isActive && (a.accountType === 'BANK' || a.accountType === 'CASH'));
  const equityAccounts = accounts.filter((a) => !a.isGroup && a.isActive && a.rootType === 'EQUITY' && a.templateKey !== 'share_capital');
  const [first, last] = [Number(distinctiveFrom), Number(distinctiveTo)];

  const problem = !shareTypeId
    ? 'Choose the class of share.'
    : needsFrom && !fromId
      ? 'Choose who the shares come from.'
      : needsTo && !toId
        ? 'Choose who the shares go to.'
        : needsFrom && needsTo && fromId === toId
          ? 'A transfer is between two different shareholders.'
          : !whole
            ? 'Give a whole number of shares.'
            : !transferDate || transferDate > today
              ? 'The date is today or earlier.'
              : (distinctiveFrom === '') !== (distinctiveTo === '')
                ? 'Give both distinctive numbers, or neither.'
                : distinctiveFrom !== '' && last - first + 1 !== n
                  ? `Distinctive numbers ${first} to ${last} are ${last - first + 1} shares, not ${n}.`
                  : posting && price === ''
                    ? 'Give the price per share to post the issue.'
                    : posting && premium < 0
                      ? `An issue below the face value of ${formatAmount(face)} is not posted from here.`
                      : posting && !accountId
                        ? 'Choose the account the money came into.'
                        : posting && premium > 0 && !premiumAccountId
                          ? 'Choose the account the premium goes to.'
                          : null;

  const onSave = () =>
    record.mutate(
      {
        kind,
        transferDate,
        shareTypeId,
        fromShareholderId: needsFrom ? fromId : undefined,
        toShareholderId: needsTo ? toId : undefined,
        shares: n,
        pricePerShare: price === '' ? undefined : Number(price),
        certificateNumber: certificateNumber.trim() || undefined,
        distinctiveFrom: distinctiveFrom === '' ? undefined : first,
        distinctiveTo: distinctiveTo === '' ? undefined : last,
        accountId: posting ? accountId : undefined,
        premiumAccountId: posting && premium > 0 ? premiumAccountId : undefined,
        remarks: remarks.trim() || undefined,
      },
      {
        onSuccess: (made) => {
          toast.success(`Entry ${made.entryNumber}: ${describeEntry(made)}${made.posted ? ', posted to the books' : ''}`);
          onDone();
        },
        onError: failed('Could not enter it in the register'),
      },
    );

  const holderOptions = (list: Shareholder[], showHolding: boolean) =>
    list.map((h) => (
      <option key={h.id} value={h.id}>
        {h.name} ({h.folioNumber}){showHolding && shareTypeId ? `: holds ${count(holds(h))}` : ''}
      </option>
    ));

  return (
    <section className={section} aria-label="New register entry" data-testid="entry-form">
      <h2 className="font-semibold">New register entry</h2>
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className={caption}>What happened</span>
          <select aria-label="Kind of entry" className={journalSelectClass} value={kind} onChange={(e) => setKind(e.target.value as ShareEntryKind)}>
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Date</span>
          <Input aria-label="Entry date" type="date" value={transferDate} max={today} onChange={(e) => setTransferDate(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Class of share</span>
          <select aria-label="Class of share" className={journalSelectClass} value={shareTypeId} onChange={(e) => setShareTypeId(e.target.value)}>
            <option value="">Choose…</option>
            {types
              .filter((t) => t.isActive || kind !== 'ISSUE')
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} (face value {formatAmount(t.faceValue)})
                </option>
              ))}
          </select>
        </label>
        {needsFrom ? (
          <label className="space-y-1 text-sm sm:col-span-2">
            <span className={caption}>From</span>
            <select aria-label="Shares from" className={journalSelectClass} value={fromId} onChange={(e) => setFromId(e.target.value)}>
              <option value="">Choose…</option>
              {holderOptions(shareTypeId ? holders.filter((h) => holds(h) > 0 || h.id === fromId) : holders, true)}
            </select>
          </label>
        ) : null}
        {needsTo ? (
          <label className="space-y-1 text-sm sm:col-span-2">
            <span className={caption}>To</span>
            <select aria-label="Shares to" className={journalSelectClass} value={toId} onChange={(e) => setToId(e.target.value)}>
              <option value="">Choose…</option>
              {holderOptions(
                holders.filter((h) => h.isActive || h.id === toId),
                false,
              )}
            </select>
          </label>
        ) : null}
        <label className="space-y-1 text-sm">
          <span className={caption}>Number of shares</span>
          <Input aria-label="Number of shares" type="number" min="1" step="1" value={shares} onChange={(e) => setShares(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Price per share (optional)</span>
          <Input aria-label="Price per share" type="number" min="0" step="0.01" value={price} placeholder={type ? formatAmount(type.faceValue) : ''} onChange={(e) => setPrice(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Certificate number (optional)</span>
          <Input aria-label="Certificate number" value={certificateNumber} maxLength={60} onChange={(e) => setCertificateNumber(e.target.value)} />
        </label>
        <div className="space-y-1 text-sm">
          <span className={caption}>Distinctive numbers (optional)</span>
          <div className="flex items-center gap-1">
            <Input aria-label="First distinctive number" type="number" min="1" step="1" value={distinctiveFrom} onChange={(e) => setDistinctiveFrom(e.target.value)} />
            <span className="text-xs text-muted-foreground">to</span>
            <Input aria-label="Last distinctive number" type="number" min="1" step="1" value={distinctiveTo} onChange={(e) => setDistinctiveTo(e.target.value)} />
          </div>
        </div>
        <label className="space-y-1 text-sm sm:col-span-4">
          <span className={caption}>Remarks (optional)</span>
          <Input aria-label="Entry remarks" value={remarks} maxLength={500} onChange={(e) => setRemarks(e.target.value)} />
        </label>
      </div>

      {kind === 'ISSUE' ? (
        <div className="space-y-2 rounded-lg border border-border/60 p-3">
          <label className={cn('flex items-center gap-2 text-sm', status?.books !== 'ACTIVE' && 'text-muted-foreground')}>
            <input type="checkbox" checked={posting} disabled={status?.books !== 'ACTIVE'} onChange={(e) => setPost(e.target.checked)} />
            Post the money to the books{status?.books === 'ACTIVE' ? '' : ': needs active books'}
          </label>
          {posting ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-sm">
                <span className={caption}>Money received into</span>
                <select aria-label="Money received into" className={journalSelectClass} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                  <option value="">Choose…</option>
                  {moneyAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} {a.name}
                    </option>
                  ))}
                </select>
              </label>
              {premium > 0 ? (
                <label className="space-y-1 text-sm">
                  <span className={caption}>Premium of {formatAmount(premium)} goes to</span>
                  <select aria-label="Premium account" className={journalSelectClass} value={premiumAccountId} onChange={(e) => setPremiumAccountId(e.target.value)}>
                    <option value="">Choose…</option>
                    {equityAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} {a.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Left unticked, only the register is written (shares issued before the books started, or for something other than money).</p>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">A {kind === 'TRANSFER' ? 'transfer' : 'buy-back'} writes the register only. Enter any money the company paid or received as a journal.</p>
      )}

      {amount !== null ? (
        <p className="text-sm" data-testid="entry-amount">
          {count(n)} shares at {formatAmount(price)}: <span className="font-medium tabular-nums">{formatAmount(amount)}</span>
          {posting && type && premium >= 0 ? ` (${formatAmount(n * face)} to Share Capital${premium > 0 ? `, ${formatAmount(premium)} premium` : ''})` : ''}
        </p>
      ) : null}
      {problem ? (
        <p className="text-sm text-muted-foreground" data-testid="entry-problem">
          {problem}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button onClick={onSave} disabled={problem !== null || record.isPending}>
          {record.isPending ? 'Entering…' : 'Enter in the register'}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </section>
  );
}

function ShareholdersSection({ holders, canChange }: { holders: Shareholder[]; canChange: boolean }) {
  const remove = useDeleteShareholder();
  const { confirm, confirmDialog } = useConfirm();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const current = editing && editing !== 'new' ? (holders.find((h) => h.id === editing) ?? null) : null;
  return (
    <section className={section} aria-labelledby="shareholders-heading">
      {confirmDialog}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="shareholders-heading" className="font-semibold">
            Shareholders
          </h2>
          <p className="text-xs text-muted-foreground">The register of members, by folio.</p>
        </div>
        {canChange ? (
          <Button size="sm" variant="outline" onClick={() => setEditing('new')}>
            New shareholder
          </Button>
        ) : null}
      </div>
      {editing ? <ShareholderEditor key={editing} holder={current} onDone={() => setEditing(null)} /> : null}
      {holders.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[48rem] text-sm" data-testid="shareholders-table">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Folio</th>
                <th className={th}>Shareholder</th>
                <th className={th}>PAN</th>
                <th className={th}>Contact</th>
                <th className={th}>Holds</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {holders.map((h) => (
                <tr key={h.id} className={cn('border-b border-border/60 align-top last:border-0', !h.isActive && 'text-muted-foreground')}>
                  <td className={td}>{h.folioNumber}</td>
                  <td className={cn(td, 'font-medium')}>
                    {h.name}
                    {h.isActive ? '' : ' (inactive)'}
                    <p className="text-xs font-normal text-muted-foreground">{SHAREHOLDER_KIND_LABEL[h.kind]}</p>
                  </td>
                  <td className={td}>{h.pan ?? '—'}</td>
                  <td className={cn(td, 'text-xs')}>{[h.email, h.phone].filter(Boolean).join(' · ') || '—'}</td>
                  <td className={td}>{h.holdings.length ? h.holdings.map((x) => `${count(x.shares)} ${x.shareType}`).join(', ') : '—'}</td>
                  <td className={cn(td, 'text-right')}>
                    {canChange ? (
                      <div className="flex justify-end gap-1">
                        <Button aria-label={`Edit ${h.name}`} size="sm" variant="ghost" onClick={() => setEditing(h.id)}>
                          Edit
                        </Button>
                        {!h.inRegister ? (
                          <Button aria-label={`Delete ${h.name}`} size="sm" variant="ghost" disabled={remove.isPending} onClick={async () => {
                              if (await confirm({ title: `Delete ${h.name}?`, confirmLabel: 'Delete', variant: 'destructive' }))
                                remove.mutate(h.id, { onSuccess: () => toast.success(`${h.name} deleted`), onError: failed('Could not delete the shareholder') });
                            }}
                          >
                            Delete
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No shareholders yet.</p>
      )}
    </section>
  );
}

function ShareholderEditor({ holder, onDone }: { holder: Shareholder | null; onDone: () => void }) {
  const save = useSaveShareholder();
  const [name, setName] = useState(holder?.name ?? '');
  const [folioNumber, setFolioNumber] = useState(holder?.folioNumber ?? '');
  const [kind, setKind] = useState<ShareholderKind>(holder?.kind ?? 'INDIVIDUAL');
  const [pan, setPan] = useState(holder?.pan ?? '');
  const [email, setEmail] = useState(holder?.email ?? '');
  const [phone, setPhone] = useState(holder?.phone ?? '');
  const [address, setAddress] = useState(holder?.address ?? '');
  const [isActive, setIsActive] = useState(holder?.isActive ?? true);

  const problem = !name.trim() ? 'Give the shareholder a name.' : pan.trim() && !/^[A-Za-z]{5}\d{4}[A-Za-z]$/.test(pan.trim()) ? 'A PAN is five letters, four digits and a letter.' : null;
  const onSave = () =>
    save.mutate(
      {
        id: holder?.id,
        input: { name: name.trim(), folioNumber: folioNumber.trim() || undefined, kind, pan: pan.trim().toUpperCase() || undefined, email: email.trim() || undefined, phone: phone.trim() || undefined, address: address.trim() || undefined, isActive },
      },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.name} saved under folio ${saved.folioNumber}`);
          onDone();
        },
        onError: failed('Could not save the shareholder'),
      },
    );

  const title = holder ? `Edit ${holder.name}` : 'New shareholder';
  return (
    <div className="space-y-3 rounded-lg border border-border/60 p-3" role="group" aria-label={title} data-testid="shareholder-editor">
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className={caption}>Name</span>
          <Input aria-label="Shareholder name" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Folio (blank: the next free one)</span>
          <Input aria-label="Folio number" value={folioNumber} maxLength={30} onChange={(e) => setFolioNumber(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Kind</span>
          <select aria-label="Kind of shareholder" className={journalSelectClass} value={kind} onChange={(e) => setKind(e.target.value as ShareholderKind)}>
            {(Object.keys(SHAREHOLDER_KIND_LABEL) as ShareholderKind[]).map((k) => (
              <option key={k} value={k}>
                {SHAREHOLDER_KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>PAN (optional)</span>
          <Input aria-label="Shareholder PAN" value={pan} maxLength={10} onChange={(e) => setPan(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Email (optional)</span>
          <Input aria-label="Shareholder email" type="email" value={email} maxLength={200} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Phone (optional)</span>
          <Input aria-label="Shareholder phone" value={phone} maxLength={30} onChange={(e) => setPhone(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Address (optional)</span>
          <Input aria-label="Shareholder address" value={address} maxLength={500} onChange={(e) => setAddress(e.target.value)} />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
        Can be given shares
      </label>
      {problem ? (
        <p className="text-sm text-muted-foreground" data-testid="shareholder-problem">
          {problem}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button size="sm" onClick={onSave} disabled={problem !== null || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save shareholder'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </div>
  );
}

function ClassesSection({ types, canChange }: { types: ShareType[]; canChange: boolean }) {
  const remove = useDeleteShareType();
  const { confirm, confirmDialog } = useConfirm();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const current = editing && editing !== 'new' ? (types.find((t) => t.id === editing) ?? null) : null;
  return (
    <section className={section} aria-labelledby="classes-heading">
      {confirmDialog}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="classes-heading" className="font-semibold">
            Classes of share
          </h2>
          <p className="text-xs text-muted-foreground">Each class at its face value, with the shares in issue against those authorised.</p>
        </div>
        {canChange ? (
          <Button size="sm" variant="outline" onClick={() => setEditing('new')}>
            New class
          </Button>
        ) : null}
      </div>
      {editing ? <ClassEditor key={editing} type={current} onDone={() => setEditing(null)} /> : null}
      {types.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm" data-testid="classes-table">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Class</th>
                <th className={cn(th, 'text-right')}>Face value</th>
                <th className={cn(th, 'text-right')}>Authorised</th>
                <th className={cn(th, 'text-right')}>In issue</th>
                <th className={cn(th, 'text-right')}>Unissued</th>
                <th className={cn(th, 'text-right')}>Paid-up</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {types.map((t) => (
                <tr key={t.id} className={cn('border-b border-border/60 last:border-0', !t.isActive && 'text-muted-foreground')}>
                  <td className={cn(td, 'font-medium')}>
                    {t.name}
                    {t.isActive ? '' : ' (inactive)'}
                    <p className="text-xs font-normal text-muted-foreground">{SHARE_CLASS_LABEL[t.shareClass]}</p>
                  </td>
                  <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(t.faceValue)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{t.authorisedShares === null ? 'No limit' : count(t.authorisedShares)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{count(t.issued)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{t.unissued === null ? '—' : count(t.unissued)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(t.paidUp)}</td>
                  <td className={cn(td, 'text-right')}>
                    {canChange ? (
                      <div className="flex justify-end gap-1">
                        <Button aria-label={`Edit ${t.name}`} size="sm" variant="ghost" onClick={() => setEditing(t.id)}>
                          Edit
                        </Button>
                        {!t.inUse ? (
                          <Button aria-label={`Delete ${t.name}`} size="sm" variant="ghost" disabled={remove.isPending} onClick={async () => {
                              if (await confirm({ title: `Delete the class ${t.name}?`, confirmLabel: 'Delete', variant: 'destructive' }))
                                remove.mutate(t.id, { onSuccess: () => toast.success(`${t.name} deleted`), onError: failed('Could not delete the class') });
                            }}
                          >
                            Delete
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No classes of share yet. Add one, then the shareholders, then enter the shares issued.</p>
      )}
    </section>
  );
}

function ClassEditor({ type, onDone }: { type: ShareType | null; onDone: () => void }) {
  const save = useSaveShareType();
  const [name, setName] = useState(type?.name ?? '');
  const [shareClass, setShareClass] = useState<ShareClass>(type?.shareClass ?? 'EQUITY');
  const [faceValue, setFaceValue] = useState(type ? String(Number(type.faceValue)) : '10');
  const [authorised, setAuthorised] = useState(type?.authorisedShares ? String(type.authorisedShares) : '');
  const [isActive, setIsActive] = useState(type?.isActive ?? true);

  const limit = Number(authorised);
  const problem = !name.trim()
    ? 'Give the class a name.'
    : !(Number(faceValue) > 0)
      ? 'Give its face value.'
      : authorised !== '' && !(Number.isInteger(limit) && limit > 0)
        ? 'Authorised shares are a whole number.'
        : authorised !== '' && type && limit < type.issued
          ? `${count(type.issued)} are in issue: the authorised number cannot be lower.`
          : null;
  const onSave = () =>
    save.mutate(
      { id: type?.id, input: { name: name.trim(), shareClass, faceValue: Number(faceValue), authorisedShares: authorised === '' ? null : limit, isActive } },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.name} saved`);
          onDone();
        },
        onError: failed('Could not save the class'),
      },
    );

  const title = type ? `Edit ${type.name}` : 'New class of share';
  return (
    <div className="space-y-3 rounded-lg border border-border/60 p-3" role="group" aria-label={title} data-testid="class-editor">
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="space-y-1 text-sm">
          <span className={caption}>Name</span>
          <Input aria-label="Class name" value={name} maxLength={80} placeholder="Equity shares" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Kind</span>
          <select aria-label="Kind of share" className={journalSelectClass} value={shareClass} onChange={(e) => setShareClass(e.target.value as ShareClass)}>
            {(Object.keys(SHARE_CLASS_LABEL) as ShareClass[]).map((c) => (
              <option key={c} value={c}>
                {SHARE_CLASS_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Face value of one share</span>
          <Input aria-label="Face value" type="number" min="0.01" step="0.01" value={faceValue} disabled={Boolean(type?.inUse)} onChange={(e) => setFaceValue(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Authorised shares (blank: no limit)</span>
          <Input aria-label="Authorised shares" type="number" min="1" step="1" value={authorised} onChange={(e) => setAuthorised(e.target.value)} />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
        Takes new issues
      </label>
      {type?.inUse ? <p className="text-xs text-muted-foreground">Shares of this class are in the register, so its face value stays as it is.</p> : null}
      {problem ? (
        <p className="text-sm text-muted-foreground" data-testid="class-problem">
          {problem}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button size="sm" onClick={onSave} disabled={problem !== null || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save class'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </div>
  );
}

export default ShareRegisterPage;
