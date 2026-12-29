import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { useMemo, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useGlAccounts, type GlAccount } from '@/hooks/accounting/use-accounting-status';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { useTdsOverview } from '@/hooks/compliance/use-tds';
import {
  assessmentYearOf,
  fiscalYearOf,
  fiscalYearOfAssessmentYear,
  isAssessmentYear,
  QUARTER_LABEL,
  useAllocateTdsChallan,
  useCreateTdsChallan,
  useDeallocateTdsChallan,
  useTdsChallan,
  useTdsChallans,
  useUnpaidTdsDeductions,
  useVoidTdsChallan,
  type TdsChallan,
  type TdsDeduction,
} from '@/hooks/compliance/use-tds-challans';
import { useShops } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { rowOpenProps } from '@/lib/row-open';
import { formatDate } from '../accounting/format-date';

/**
 * TDS challans (accounting roadmap 2, slice 9.5): TDS paid to the government on a challan (ITNS 281), with its BSR code,
 * serial number and date, and the deductions (bills' and advances' TDS) it paid. Recording one posts it: Dr TDS Payable,
 * Dr Interest and Fees on Taxes for any interest or fee, Cr the bank. ?challan= opens one.
 */

const today = () => new Date().toISOString().slice(0, 10);
const n = (v: string) => (v.trim() === '' ? 0 : Number(v));
const cin = (c: Pick<TdsChallan, 'bsrCode' | 'challanSerial' | 'depositDate'>) => `${c.bsrCode} / ${formatDate(c.depositDate)} / ${c.challanSerial}`;

/** The assessment year a challan paid on a day is most likely for: that of the TDS due by then (last month's). */
export function defaultAssessmentYear(depositDate: string): string {
  const d = new Date(`${depositDate}T00:00:00Z`);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return assessmentYearOf(fiscalYearOf(d.toISOString().slice(0, 10)));
}

const bankAccount = (a: GlAccount) => !a.isGroup && a.isActive && !a.isFrozen && (a.accountType === 'BANK' || a.accountType === 'CASH');
const expenseAccount = (a: GlAccount) => !a.isGroup && a.isActive && !a.isFrozen && a.rootType === 'EXPENSE';

/** Deductions with a tick each; the ones ticked are `chosen` (by document id). */
function DeductionPicker({ rows, chosen, onToggle }: { rows: TdsDeduction[]; chosen: Set<string>; onToggle: (id: string) => void }) {
  if (!rows.length) return <EmptyState compact title="No deductions under this section are waiting to be paid." />;
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full min-w-[36rem] text-sm" data-testid="tds-deductions">
        <thead className="border-b border-border text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-2 py-2 font-medium">
              <span className="sr-only">Paid with it</span>
            </th>
            <th className="px-2 py-2 font-medium">Deducted on</th>
            <th data-mobile-cell="title" className="px-2 py-2 font-medium">Document</th>
            <th data-mobile-cell="wide" className="px-2 py-2 font-medium">Supplier</th>
            <th data-mobile-cell="amount" className="px-2 py-2 text-right font-medium">TDS</th>
            <th className="px-2 py-2 font-medium">Due</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.documentId} className="border-b border-border/60 last:border-0">
              <td className="px-2 py-1.5">
                <input type="checkbox" aria-label={`Paid ${d.documentNumber}`} checked={chosen.has(d.documentId)} onChange={() => onToggle(d.documentId)} />
              </td>
              <td className="px-2 py-1.5 whitespace-nowrap">{formatDate(d.date)}</td>
              <td className="px-2 py-1.5">
                {d.documentType === 'BILL' ? `Bill ${d.documentNumber}` : `Advance ${d.documentNumber}`}
                {d.reference ? <span className="block text-xs text-muted-foreground">{d.reference}</span> : null}
              </td>
              <td className="px-2 py-1.5">{d.supplierName}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{formatAmount(d.tds)}</td>
              <td className="px-2 py-1.5 whitespace-nowrap">{formatDate(d.dueDate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ChallanForm({ onDone, onCancel }: { onDone: (id: string) => void; onCancel: () => void }) {
  const user = useAuthStore((s) => s.user);
  const { data: shops = [] } = useShops();
  const { data: accounts = [] } = useGlAccounts();
  const { data: setup } = useTdsOverview({ quiet: true });
  const create = useCreateTdsChallan();
  const [head, setHead] = useState({ shopId: user?.shopId ?? '', sectionId: '', minorHead: '200', assessmentYear: '', bsrCode: '', challanSerial: '', depositDate: today(), tds: '', surcharge: '', cess: '', interest: '', fee: '', other: '', bankAccountId: '', expenseAccountId: '', remarks: '', quarter: '' });
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const assessmentYear = head.assessmentYear || (head.depositDate ? defaultAssessmentYear(head.depositDate) : '');
  // A challan pays one financial year's TDS (its assessment year's): only that year's deductions are offered.
  const unpaid = useUnpaidTdsDeductions(head.sectionId || null, head.depositDate || undefined, isAssessmentYear(assessmentYear) ? assessmentYear : undefined);
  const set = (patch: Partial<typeof head>) => setHead((h) => ({ ...h, ...patch }));

  const banks = useMemo(() => accounts.filter(bankAccount), [accounts]);
  const expenses = useMemo(() => accounts.filter(expenseAccount), [accounts]);
  const usesAccounts = accounts.length > 0;
  const defaultExpense = accounts.find((a) => a.templateKey === 'tax_interest_fees' && expenseAccount(a))?.id ?? '';
  const expenseId = head.expenseAccountId || defaultExpense;
  const rows = unpaid.data ?? [];
  const picked = rows.filter((d) => chosen.has(d.documentId));
  const pickedTds = picked.reduce((sum, d) => sum + Number(d.tds), 0);
  // The TDS defaults to the deductions ticked, until it is given.
  const tds = head.tds === '' ? pickedTds : n(head.tds);
  const charges = n(head.interest) + n(head.fee) + n(head.other);
  const tax = tds + n(head.surcharge) + n(head.cess);
  const total = tax + charges;
  // Interest or a late fee alone: no deduction places it in a quarter's return, so it says which.
  const chargesOnly = !(tax > 0) && charges > 0;
  const toggle = (id: string) =>
    setChosen((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const problem = !head.shopId
    ? 'Choose the shop whose books the payment goes in'
    : !head.sectionId
      ? 'Choose the section (nature of payment)'
      : !/^\d{7}$/.test(head.bsrCode.trim())
        ? 'Give the BSR code (7 digits) on the challan'
        : !/^\d{5}$/.test(head.challanSerial.trim())
          ? 'Give the challan serial number (5 digits)'
          : !head.depositDate
            ? 'Give the date it was paid'
            : !isAssessmentYear(assessmentYear)
              ? 'Give the assessment year, e.g. 2027-28'
              : !(total > 0)
                ? 'Give what it paid: the TDS (or tick the deductions it paid), interest or a fee'
                : pickedTds > tax + 0.001
                  ? `The deductions ticked come to ${formatAmount(pickedTds)}, more than the TDS on the challan`
                  : chargesOnly && !head.quarter
                    ? 'Choose the quarter whose return the interest or fee is for'
                    : usesAccounts && !head.bankAccountId
                      ? 'Choose the bank or cash account it was paid from'
                      : usesAccounts && charges > 0 && !expenseId
                        ? 'Choose the account interest, fee and other are charged to'
                        : null;

  const save = () =>
    create.mutate(
      {
        shopId: head.shopId,
        sectionId: head.sectionId,
        minorHead: head.minorHead,
        assessmentYear,
        bsrCode: head.bsrCode.trim(),
        challanSerial: head.challanSerial.trim(),
        depositDate: head.depositDate,
        tds,
        ...(n(head.surcharge) ? { surcharge: n(head.surcharge) } : {}),
        ...(n(head.cess) ? { cess: n(head.cess) } : {}),
        ...(n(head.interest) ? { interest: n(head.interest) } : {}),
        ...(n(head.fee) ? { fee: n(head.fee) } : {}),
        ...(n(head.other) ? { other: n(head.other) } : {}),
        ...(usesAccounts ? { bankAccountId: head.bankAccountId, ...(charges > 0 ? { expenseAccountId: expenseId } : {}) } : {}),
        ...(head.remarks.trim() ? { remarks: head.remarks.trim() } : {}),
        ...(chargesOnly ? { quarter: Number(head.quarter) } : {}),
        supplierBillIds: picked.filter((d) => d.documentType === 'BILL').map((d) => d.documentId),
        paymentEntryIds: picked.filter((d) => d.documentType === 'ADVANCE').map((d) => d.documentId),
      },
      {
        onSuccess: (challan) => {
          toast.success(`Challan ${cin(challan)} recorded`);
          onDone(challan.id);
        },
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not record the challan')),
      },
    );

  const amount = (key: 'surcharge' | 'cess' | 'interest' | 'fee' | 'other', label: string) => (
    <div className="space-y-1">
      <Label htmlFor={`challan-${key}`}>{label}</Label>
      <Input id={`challan-${key}`} inputMode="decimal" placeholder="0.00" value={head[key]} onChange={(e) => set({ [key]: e.target.value })} />
    </div>
  );

  return (
    <section className="space-y-4 rounded-lg border border-border bg-card p-4" aria-labelledby="challan-form-heading" data-testid="challan-form">
      <div>
        <h2 id="challan-form-heading" className="font-semibold">
          Record a challan
        </h2>
        <p className="text-sm text-muted-foreground">As the challan (ITNS 281) gives it: the BSR code, serial number and date it was paid, and what it paid. Tick the deductions it paid.</p>
      </div>

      <div className="m-fields grid gap-3 sm:grid-cols-4">
        <div className="space-y-1">
          <Label htmlFor="challan-shop">Shop</Label>
          <ChoiceSelect
            id="challan-shop"
            aria-label="Shop"
            emptyLabel="Choose…"
            value={head.shopId}
            onValueChange={(next) => set({ shopId: next })}
            options={shops.map((s) => ({ value: s.id, label: s.shopName }))}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="challan-section">Nature of payment</Label>
          <ChoiceSelect
            id="challan-section"
            aria-label="Nature of payment"
            emptyLabel="Choose…"
            value={head.sectionId}
            onValueChange={(next) => {
              set({ sectionId: next });
              setChosen(new Set());
            }}
            options={(setup?.sections ?? []).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="challan-bsr">BSR code</Label>
          <Input id="challan-bsr" inputMode="numeric" maxLength={7} placeholder="0510032" value={head.bsrCode} onChange={(e) => set({ bsrCode: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="challan-serial">Challan serial number</Label>
          <Input id="challan-serial" inputMode="numeric" maxLength={5} placeholder="00123" value={head.challanSerial} onChange={(e) => set({ challanSerial: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="challan-date">Date paid</Label>
          <Input id="challan-date" type="date" max={today()} value={head.depositDate} onChange={(e) => set({ depositDate: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="challan-ay">Assessment year</Label>
          <Input
            id="challan-ay"
            placeholder="2027-28"
            maxLength={7}
            value={assessmentYear}
            onChange={(e) => {
              set({ assessmentYear: e.target.value });
              setChosen(new Set());
            }}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="challan-minor-head">Minor head</Label>
          <ChoiceSelect
            id="challan-minor-head"
            aria-label="Minor head"
            value={head.minorHead}
            onValueChange={(next) => set({ minorHead: next })}
            options={[{ value: '200', label: '200 · TDS payable by the taxpayer' }, { value: '400', label: '400 · On regular assessment' }]}
          />
        </div>
        {usesAccounts ? (
          <div className="space-y-1">
            <Label htmlFor="challan-bank">Paid from</Label>
            <ChoiceSelect
              id="challan-bank"
              aria-label="Paid from"
              emptyLabel="Choose…"
              value={head.bankAccountId}
              onValueChange={(next) => set({ bankAccountId: next })}
              options={banks.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))}
            />
          </div>
        ) : null}
      </div>

      {head.sectionId ? (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">Deductions it paid</h3>
          {unpaid.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : <DeductionPicker rows={rows} chosen={chosen} onToggle={toggle} />}
        </div>
      ) : null}

      <div className="m-fields grid gap-3 sm:grid-cols-6">
        <div className="space-y-1">
          <Label htmlFor="challan-tds">TDS</Label>
          <Input id="challan-tds" inputMode="decimal" placeholder={pickedTds ? formatAmount(pickedTds) : '0.00'} value={head.tds} onChange={(e) => set({ tds: e.target.value })} />
        </div>
        {amount('surcharge', 'Surcharge')}
        {amount('cess', 'Cess')}
        {amount('interest', 'Interest')}
        {amount('fee', 'Fee (234E)')}
        {amount('other', 'Other')}
      </div>
      {usesAccounts && charges > 0 ? (
        <div className="space-y-1 sm:w-80">
          <Label htmlFor="challan-expense">Interest, fee and other charged to</Label>
          <ChoiceSelect
            id="challan-expense"
            aria-label="Interest, fee and other charged to"
            emptyLabel="Choose…"
            value={expenseId}
            onValueChange={(next) => set({ expenseAccountId: next })}
            options={expenses.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))}
          />
        </div>
      ) : null}
      {chargesOnly ? (
        <div className="space-y-1 sm:w-80">
          <Label htmlFor="challan-quarter">For the return of</Label>
          <ChoiceSelect
            id="challan-quarter"
            aria-label="For the return of"
            emptyLabel="Choose…"
            value={head.quarter}
            onValueChange={(next) => set({ quarter: next })}
            options={[1, 2, 3, 4].map((q) => ({ value: String(q), label: `${QUARTER_LABEL[q]}${isAssessmentYear(assessmentYear) ? ` ${fiscalYearOfAssessmentYear(assessmentYear)}` : ''}` }))}
          />
          <p className="text-xs text-muted-foreground">It pays no TDS, so no deduction places it: say which quarter&apos;s Form 26Q it goes in.</p>
        </div>
      ) : null}
      <div className="space-y-1">
        <Label htmlFor="challan-remarks">Remarks</Label>
        <Input id="challan-remarks" value={head.remarks} onChange={(e) => set({ remarks: e.target.value })} />
      </div>

      <div className="m-sticky-actions flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm" data-testid="challan-total">
          Paid on the challan <span className="font-semibold tabular-nums">₹{formatAmount(total)}</span>
          {picked.length ? <span className="text-muted-foreground"> · {picked.length} deduction{picked.length === 1 ? '' : 's'} ticked, ₹{formatAmount(pickedTds)}</span> : null}
        </p>
        <div className="flex items-center gap-2 max-md:w-full max-md:flex-wrap max-md:[&>button]:flex-1">
          {problem ? <span className="text-sm text-muted-foreground max-md:w-full">{problem}</span> : null}
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={Boolean(problem) || create.isPending} onClick={save}>
            {usesAccounts ? 'Record and post' : 'Record'}
          </Button>
        </div>
      </div>
    </section>
  );
}

function ChallanSheet({ id, canAct, onClose }: { id: string | null; canAct: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const { data: challan, isLoading, error } = useTdsChallan(id);
  const voidIt = useVoidTdsChallan();
  const allocate = useAllocateTdsChallan();
  const deallocate = useDeallocateTdsChallan();
  const [reason, setReason] = useState('');
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const unpaid = useUnpaidTdsDeductions(adding && challan ? challan.sectionId : null, challan?.depositDate, challan?.assessmentYear);
  const toggle = (docId: string) =>
    setChosen((cur) => {
      const next = new Set(cur);
      if (next.has(docId)) next.delete(docId);
      else next.add(docId);
      return next;
    });
  const posted = challan?.status === 'POSTED';
  return (
    <Sheet open={Boolean(id)} onOpenChange={(open) => (open ? null : onClose())}>
      <SheetContent className="flex w-full flex-col gap-4 overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{challan ? `Challan ${challan.challanSerial}` : 'Challan'}</SheetTitle>
          <SheetDescription>{challan ? `${cin(challan)} · ${challan.section.code} · AY ${challan.assessmentYear} · minor head ${challan.minorHead}` : null}</SheetDescription>
        </SheetHeader>
        {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {error ? <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(error, 'Could not open the challan')}</p> : null}
        {challan ? (
          <div className="space-y-4 text-sm" data-testid="challan-detail">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={posted ? 'outline' : 'destructive'}>{posted ? 'posted' : 'void'}</Badge>
              <span>{challan.section.name}</span>
            </div>
            {!posted && challan.voidReason ? <p className="rounded-md bg-destructive/10 p-2 text-destructive">Voided: {challan.voidReason}</p> : null}
            {challan.quarter ? (
              <p className="text-muted-foreground">
                For the return of {QUARTER_LABEL[challan.quarter]} {fiscalYearOfAssessmentYear(challan.assessmentYear)}
              </p>
            ) : null}
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(
                [
                  ['TDS', challan.tds],
                  ['Interest', challan.interest],
                  ['Fee', challan.fee],
                  ['Paid', challan.total],
                ] as const
              ).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className={label === 'Paid' ? 'font-semibold tabular-nums' : 'tabular-nums'}>₹{formatAmount(value)}</dd>
                </div>
              ))}
            </dl>
            {Number(challan.interestDue) > Number(challan.interest) ? (
              <p className="rounded-md bg-amber-500/10 p-2 text-amber-800 dark:text-amber-200" data-testid="challan-interest">
                Some of this TDS was paid after its due date: interest of ₹{formatAmount(challan.interestDue)} may be due (1.5% a month or part of one), and the challan paid ₹{formatAmount(challan.interest)}.
              </p>
            ) : null}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-medium">
                  Deductions it paid <span className="font-normal text-muted-foreground">· ₹{formatAmount(challan.allocated)} matched, ₹{formatAmount(challan.unallocated)} not</span>
                </h3>
                {canAct && posted && !adding ? (
                  <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
                    Add deductions
                  </Button>
                ) : null}
              </div>
              {challan.allocations.length ? (
                <div className="overflow-x-auto rounded-md border border-border">
                  <table className="w-full min-w-[34rem] text-sm" data-testid="challan-allocations">
                    <thead className="border-b border-border text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="px-2 py-2 font-medium">Deducted on</th>
                        <th data-mobile-cell="title" className="px-2 py-2 font-medium">Document</th>
                        <th data-mobile-cell="wide" className="px-2 py-2 font-medium">Supplier</th>
                        <th data-mobile-cell="amount" className="px-2 py-2 text-right font-medium">TDS</th>
                        <th className="px-2 py-2 font-medium">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {challan.allocations.map((a) => (
                        <tr key={a.id} className="border-b border-border/60 last:border-0" {...rowOpenProps(a.documentType === 'BILL' && (() => navigate(`/supplier-bills/${a.documentId}`)))}>
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            {formatDate(a.date)}
                            {a.late ? <span className="block text-xs text-amber-700 dark:text-amber-300">paid late (due {formatDate(a.dueDate)})</span> : null}
                          </td>
                          <td className="px-2 py-1.5">
                            {a.documentType === 'BILL' ? (
                              <Link to={`/supplier-bills/${a.documentId}`} className="text-primary hover:underline">
                                Bill {a.documentNumber}
                              </Link>
                            ) : (
                              `Advance ${a.documentNumber}`
                            )}
                          </td>
                          <td className="px-2 py-1.5">{a.supplierName}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{formatAmount(a.tds)}</td>
                          <td className="px-2 py-1.5 text-right">
                            {canAct && posted ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={deallocate.isPending}
                                onClick={() => deallocate.mutate({ id: challan.id, allocationId: a.id }, { onError: (e) => toast.error(getApiErrorMessage(e, 'Could not take it off')) })}
                              >
                                Take off
                              </Button>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-muted-foreground">No deductions are matched to it yet.</p>
              )}
              {adding ? (
                <div className="space-y-2 rounded-md border border-border p-3">
                  {unpaid.isLoading ? <p className="text-muted-foreground">Loading…</p> : <DeductionPicker rows={unpaid.data ?? []} chosen={chosen} onToggle={toggle} />}
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={!chosen.size || allocate.isPending}
                      onClick={() => {
                        const rows = (unpaid.data ?? []).filter((d) => chosen.has(d.documentId));
                        allocate.mutate(
                          { id: challan.id, supplierBillIds: rows.filter((d) => d.documentType === 'BILL').map((d) => d.documentId), paymentEntryIds: rows.filter((d) => d.documentType === 'ADVANCE').map((d) => d.documentId) },
                          { onSuccess: () => { setAdding(false); setChosen(new Set()); }, onError: (e) => toast.error(getApiErrorMessage(e, 'Could not add them')) },
                        );
                      }}
                    >
                      Add
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => { setAdding(false); setChosen(new Set()); }}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
            {challan.bankAccount ? (
              <p className="text-muted-foreground">
                Paid from {challan.bankAccount.code} {challan.bankAccount.name}; cleared {challan.payableAccount ? `${challan.payableAccount.code} ${challan.payableAccount.name}` : '—'}
                {challan.expenseAccount ? `; interest and fee to ${challan.expenseAccount.code} ${challan.expenseAccount.name}` : ''}.
                {challan.vouchers.length ? ` Vouchers: ${challan.vouchers.map((v) => `${v.sourceEvent.startsWith('REVERSE') ? 'reversed' : 'posted'} ${formatDate(v.postingDate)}`).join(', ')}.` : ''}
              </p>
            ) : (
              <p className="text-muted-foreground">Recorded without the books: no voucher.</p>
            )}
            {canAct && posted ? (
              <div className="space-y-2 rounded-md border border-border p-3">
                <Label htmlFor="challan-void-reason">Void it</Label>
                <p className="text-xs text-muted-foreground">Its voucher is reversed today, and the deductions it paid are waiting to be paid again.</p>
                <div className="flex gap-2">
                  <Input id="challan-void-reason" placeholder="Why" value={reason} onChange={(e) => setReason(e.target.value)} />
                  <Button
                    variant="destructive"
                    disabled={!reason.trim() || voidIt.isPending}
                    onClick={() =>
                      voidIt.mutate(
                        { id: challan.id, reason: reason.trim() },
                        { onSuccess: () => { toast.success(`Challan ${challan.challanSerial} voided`); setReason(''); }, onError: (e) => toast.error(getApiErrorMessage(e, 'Could not void it')) },
                      )
                    }
                  >
                    Void
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function ChallansTable({ rows, onOpen }: { rows: TdsChallan[]; onOpen: (id: string) => void }) {
  if (!rows.length) return <EmptyState compact title="No challans yet." />;
  return (
    <div className="relative overflow-x-auto rounded-lg border border-border bg-card">
      <table className="w-full min-w-[44rem] text-sm" data-testid="challan-list">
        <thead className="border-b border-border text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Challan</th>
            <th className="px-3 py-2 font-medium">Section</th>
            <th data-mobile-cell="amount" className="px-3 py-2 text-right font-medium">TDS</th>
            <th className="px-3 py-2 text-right font-medium">Paid</th>
            <th className="px-3 py-2 text-right font-medium">Not matched</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-border/60 last:border-0" {...rowOpenProps(() => onOpen(r.id))}>
              <td className="px-3 py-2">
                <button type="button" className="font-medium text-primary hover:underline max-md:text-left" onClick={() => onOpen(r.id)}>
                  {r.bsrCode} / {r.challanSerial}
                </button>
                <span className="block text-xs text-muted-foreground">
                  {formatDate(r.depositDate)}
                  {r.status === 'VOID' ? ' · void' : ''}
                </span>
              </td>
              <td className="px-3 py-2">{r.section.code}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatAmount(r.tds)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatAmount(r.total)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{r.status === 'VOID' ? '—' : formatAmount(r.unallocated, true)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TdsChallansPage() {
  const user = useAuthStore((s) => s.user);
  const canAct = hasPermission(user, 'compliance:write');
  const [params, setParams] = useSearchParams();
  const challanId = params.get('challan');
  const [creating, setCreating] = useState(false);
  const list = useTdsChallans();

  return (
    <div className="space-y-6">
      <PageHeader title="TDS challans" description="TDS paid to the government: each challan's BSR code, serial number and date, and the deductions it paid.">
        <Button variant="outline" asChild>
          <Link to="/compliance/tds/26q">Form 26Q</Link>
        </Button>
        {canAct && !creating ? <Button onClick={() => setCreating(true)}>Record a challan</Button> : null}
      </PageHeader>
      {canAct && creating ? (
        <ChallanForm
          onCancel={() => setCreating(false)}
          onDone={(id) => {
            setCreating(false);
            setParams({ challan: id }, { replace: true });
          }}
        />
      ) : null}
      {list.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : list.error ? <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(list.error, 'Could not load the challans')}</p> : <ChallansTable rows={list.data ?? []} onOpen={(id) => setParams({ challan: id })} />}
      <ChallanSheet id={challanId} canAct={canAct} onClose={() => setParams({}, { replace: true })} />
    </div>
  );
}

export default TdsChallansPage;
