import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FilterChips } from '@/components/FilterChips';
import { HrBankFileSheet } from '@/components/hr/HrBankFileSheet';
import { HrPayFromBankSheet, HrSettleSheet } from '@/components/hr/HrBankPaySheets';
import { HrFold } from '@/components/hr/HrFold';
import { HrHeadedList } from '@/components/hr/HrHeadedList';
import { HrButtons, HrItem, HrLocked, HrSection, HrText } from '@/components/hr/HrParts';
import { HrPaymentItem } from '@/components/hr/HrPaymentItem';
import { HrChangePaymentSheet, HrRecordPaymentSheet } from '@/components/hr/HrPaymentSheets';
import { HrRunBar } from '@/components/hr/HrRunParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SearchBar } from '@/components/SearchBar';
import { SelectField } from '@/components/SelectField';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useRunBank, useRunPayments } from '@/hooks/use-hr-pay-runs';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { useWholeList } from '@/hooks/use-whole-list';
import { describeError } from '@/lib/errors';
import { canSend, settlesOf, type Settled } from '@/lib/hr/bank-pay';
import { hrKeys } from '@/lib/hr/hr-keys';
import { employeePath } from '@/lib/hr/hr-links';
import { bankPath } from '@/lib/hr/hr-pages';
import {
  canTick, chosenOf, filesSummary, goneText, madeText, named, namesApart, PAYMENT_ORDERS, paymentChips, paymentOrderOf, paymentRows, paymentShowOf, paymentsSummary, stepsOf, type MayPay, type PaymentOrder, type PaymentRow, type PaymentShow, type PaymentStep,
} from '@/lib/hr/payment-text';
import type { FullRun, PaymentFile, RunPayment, RunPayments } from '@/lib/hr/run-types';
import { may, slipLinks } from '@/lib/hr/run-view';

type Props = {
  run: FullRun;
  /** The run is as the server has it. */
  isFresh: boolean;
  isInFront: boolean;
  sender: HrSender;
  /** Above the payments, and away with them. */
  head: ReactElement;
  /** What stopped a step. It stands over the page, as this part goes away when the run went back to draft meanwhile. */
  onNotice: (text: string) => void;
  onPayslips: () => void;
};
/** With the payments and the files as they were when the window opened. */
type Asking = ({ window: 'record' | 'bank'; payments: RunPayment[] } | { window: 'file'; payments: RunPayment[]; /** The file is there, and nowhere else. */ isMade?: true } | { window: 'change'; payment: RunPayment; step: PaymentStep } | { window: 'settle'; payment: RunPayment; as: Settled }) & { files: PaymentFile[] };

const rowId = ({ id }: PaymentRow) => id;
/** More than these need a search. */
const MANY = 12;
const NOBODY: ReadonlySet<string> = new Set();
/** Mostly because the Owner has hidden their pay. */
const SOMEBODY_GONE = 'The window was closed, because somebody in it is not in the list of payments any more. Look at the list below.';

/** Who of an approved run is still to be paid, and who was. Nothing here moves money but paying from a connected bank. The website's payroll/payments/PaymentsPart. */
export function HrRunPayments({ run, isFresh, isInFront, sender, head, onNotice, onPayslips }: Props) {
  const { id } = run;
  const { changes, isOwner } = usePayRights();
  const query = useRunPayments(id, isInFront);
  const { bank, isCurrent: isBankCurrent } = useRunBank(id, isInFront && isOwner);
  // What this person may not see any more does not stay on the screen.
  const { status } = describeError(query.error);
  const data = query.isError && (status === 403 || status === 404) ? undefined : query.data;
  const { payments = [], files = [] } = data ?? {};
  const [ticked, setTicked] = useState(NOBODY);
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<PaymentShow | ''>('');
  const [order, setOrder] = useState<PaymentOrder>('');
  const [asking, setAsking] = useState<Asking | null>(null);
  useBankAnswers(payments);

  const mayPay: MayPay = { mayRecord: changes && data?.mayRecord === true, mayMakeFile: changes && data?.mayMakeFile === true };
  // An old list pays somebody twice, so without the newest one nobody does anything.
  const isCurrent = query.isCurrent && isFresh;
  const isBlocked = !isCurrent || sender.isBusy(id);
  const { chosen, toRecord, toFile, words } = chosenOf(payments, ticked, mayPay);

  const mayPayFromBank = changes && bank?.mayPay === true;
  const toSend = mayPayFromBank ? toRecord.filter(canSend) : [];
  const rows = paymentRows(payments, { search, show, order });
  const list = useWholeList({ ...query, data }, rows, rowId);
  const toTick = rows.flatMap((row) => (row.row === 'payment' && canTick(row.payment, mayPay) ? [row.payment.id] : []));
  const mayTick = payments.some((payment) => canTick(payment, mayPay));
  const isPart = search.trim() !== '' || show !== '';
  const chips = paymentChips(payments, show);

  // No bank is connected any more.
  if (asking?.window === 'bank' && !bank) setAsking(null);
  // For everybody but the Owner somebody can go from the list while a window with their amount is open. A file that is made stays, without them.
  const meant = asking === null || isOwner ? [] : 'payments' in asking ? asking.payments : [asking.payment];
  const gone = new Set(meant.flatMap((one) => (payments.some(({ id: now }) => now === one.id) ? [] : [one.id])));
  const isOver = gone.size > 0 && !(asking?.window === 'file' && asking.isMade);
  const open = isOver ? null : asking;
  useEffect(() => {
    if (!isOver) return;
    setAsking(null);
    onNotice(SOMEBODY_GONE);
  }, [isOver, onNotice]);

  function tick(ids: readonly string[], isOn: boolean) {
    setTicked((now) => new Set(isOn ? [...now, ...ids] : [...now].filter((one) => !ids.includes(one))));
  }
  function ask(next: Asking) {
    onNotice('');
    setAsking(next);
  }
  const close = () => setAsking(null);
  function onMade() {
    setTicked(NOBODY);
    setAsking((now) => (now?.window === 'file' ? { ...now, isMade: true } : now));
  }
  const shared = {
    run, sender, onClose: close, isOffered: isCurrent && (asking?.window === 'file' ? mayPay.mayMakeFile : asking?.window === 'bank' ? mayPayFromBank && isBankCurrent : asking?.window === 'settle' ? changes && isOwner : mayPay.mayRecord),
    /** The list was another one, so whoever was ticked on it has to be ticked again. */
    onNotice: (text: string) => {
      onNotice(text);
      setTicked(NOBODY);
    },
  };

  return (
    <>
      <HrHeadedList
        list={list}
        about="the payments"
        readAgain={hrKeys.payRun(id)}
        empty={{ icon: 'cash-outline', ...emptyText(data, isPart) }}
        renderItem={(row) => (row.row === 'title' ? <HrText tone="strong">{row.title}</HrText> : (
          <HrPaymentItem
            payment={row.payment}
            files={files}
            tick={canTick(row.payment, mayPay) ? { isOn: ticked.has(row.id), onChange: (isOn) => tick([row.id], isOn) } : undefined}
            steps={stepsOf(row.payment, mayPay)}
            settles={settlesOf(row.payment, changes && isOwner)}
            isBlocked={isBlocked}
            onStep={(step) => ask({ window: 'change', payment: row.payment, step, files })}
            onSettle={(as) => ask({ window: 'settle', payment: row.payment, as, files })}
            links={linksOf(run, row.payment, data?.seesAccounts === true)}
          />
        ))}
        head={
          <>
            {head}
            {data ? <Standing data={data} mayRelease={may(run, 'release', changes)} onPayslips={onPayslips} /> : null}
            {files.length > 0 ? <Files files={files} /> : null}
            {chips.length > 0 ? <FilterChips value={show} onChange={(next) => setShow(paymentShowOf(next))} options={chips} /> : null}
            {payments.length > MANY ? <SearchBar initial={search} placeholder="Search people" onSearch={setSearch} /> : null}
            {payments.length > MANY ? <SelectField label="Order" value={order} onChange={(next) => setOrder(paymentOrderOf(next))} options={[...PAYMENT_ORDERS]} /> : null}
            {toTick.length > 1 || chosen.length > 0 ? (
              <HrButtons>
                {toTick.length > 1 ? <Button label={isPart ? `Tick the ${toTick.length} shown here` : 'Tick everybody'} variant="secondary" size="sm" fullWidth={false} disabled={isBlocked} onPress={() => tick(toTick, true)} /> : null}
                {chosen.length > 0 ? <Button label="Untick everybody" variant="ghost" size="sm" fullWidth={false} onPress={() => setTicked(NOBODY)} /> : null}
              </HrButtons>
            ) : null}
          </>
        }
      />
      {mayTick ? (
        <HrRunBar words={isBlocked ? (query.isError || !isFresh ? 'Without the newest list nobody can be paid here. Load it again first.' : 'The newest list is on its way.') : words}>
          {chosen.length > 0 ? (
            <HrButtons>
              {mayPay.mayMakeFile ? <Button label={`Make a bank file (${toFile.length})`} variant="secondary" size="sm" fullWidth={false} disabled={isBlocked || toFile.length === 0} onPress={() => ask({ window: 'file', payments: toFile, files })} /> : null}
              {mayPay.mayRecord ? <Button label={`Record payment (${toRecord.length})`} variant={mayPayFromBank ? 'secondary' : 'primary'} size="sm" fullWidth={false} disabled={isBlocked || toRecord.length === 0} onPress={() => ask({ window: 'record', payments: toRecord, files })} /> : null}
              {mayPayFromBank ? <Button label={`Pay from bank (${toSend.length})`} size="sm" fullWidth={false} disabled={isBlocked || !isBankCurrent || toSend.length === 0} onPress={() => ask({ window: 'bank', payments: toSend, files })} /> : null}
            </HrButtons>
          ) : null}
        </HrRunBar>
      ) : null}
      {open?.window === 'record' ? <HrRecordPaymentSheet {...shared} payments={open.payments} files={open.files} /> : null}
      {open?.window === 'file' ? <HrBankFileSheet {...shared} payments={open.payments} gone={gone} files={open.files} filesNow={files} isRead={!isBlocked} onMade={onMade} /> : null}
      {open?.window === 'bank' && bank ? <HrPayFromBankSheet {...shared} bank={bank} payments={open.payments} files={open.files} onSent={() => setTicked(NOBODY)} /> : null}
      {open?.window === 'settle' ? <HrSettleSheet {...shared} payment={open.payment} as={open.as} /> : null}
      {open?.window === 'change' ? <HrChangePaymentSheet {...shared} payment={open.payment} step={open.step} files={open.files} /> : null}
    </>
  );
}

/** When a connected bank has answered about some of the payments, the run itself can be another one by now. */
function useBankAnswers(payments: readonly RunPayment[]) {
  const queryClient = useQueryClient();
  const withBank = payments.filter(({ state }) => state === 'SENT').length;
  const before = useRef(withBank);
  useEffect(() => {
    if (withBank < before.current) void queryClient.invalidateQueries({ queryKey: hrKeys.payroll });
    before.current = withBank;
  }, [withBank, queryClient]);
}

/** Pages about the person, and what they get in this run. */
const linksOf = (run: FullRun, { employee: { id } }: RunPayment, seesAccounts: boolean) => [
  ...(seesAccounts ? [{ label: 'Open the bank account', to: bankPath(id) }] : []), ...slipLinks(run, id), { label: 'Open the record', to: employeePath(id) },
];

/** In place of the payments. */
function emptyText(data: RunPayments | undefined, isPart: boolean): { title: string; message: string } {
  if (data && data.payments.length > 0 && isPart) return { title: 'Nobody found', message: 'Nobody in this run fits the search.' };
  if (data && !data.made) return { title: 'This run was approved before payments were recorded here.', message: 'The Owner sends it back and approves it again.' };
  return data?.withOwner ? { title: 'No payments to show', message: 'You are not shown any payment of this run.' } : { title: 'Nobody gets money from this run.', message: 'Nothing has to be paid or recorded.' };
}

/** How far the payments are, and whose payslips no payment gives out any more. */
function Standing({ data, mayRelease, onPayslips }: { data: RunPayments; mayRelease: boolean; onPayslips: () => void }) {
  const { made, withOwner, payments, payslipsLeft = [] } = data;
  return (
    <>
      {withOwner ? <HrLocked>Part of this run is with the Owner.</HrLocked> : null}
      {!made && payments.length > 0 ? <HrSheetText tone="warning">This run was approved before payments were recorded here. The Owner sends it back and approves it again.</HrSheetText> : null}
      {made && payments.length > 0 ? <HrText>{paymentsSummary(data)}</HrText> : null}
      {payslipsLeft.length > 0 ? (
        <HrSection>
          <HrText tone="strong">{`Payslips that have still to be given out: ${named(namesApart(payslipsLeft, payments.map(({ employee }) => employee)))}`}</HrText>
          <HrText tone="muted">No payment gives them out: these people are paid already, or get no money from this run.</HrText>
          {mayRelease ? <Button label="Open the payslips" variant="secondary" size="sm" fullWidth={false} onPress={onPayslips} /> : null}
        </HrSection>
      ) : null}
    </>
  );
}

/** Every bank file that was made. One that was not uploaded yet can still pay people. */
function Files({ files }: { files: readonly PaymentFile[] }) {
  return (
    <HrFold title={`Files: ${files.length}`} summary={filesSummary(files)}>
      {files.map((file, at) => {
        const gone = goneText(file);
        return (
          <HrItem key={file.id} first={at === 0}>
            <HrText>{madeText(file)}</HrText>
            {gone ? <HrSheetText tone="warning">{gone}</HrSheetText> : null}
          </HrItem>
        );
      })}
    </HrFold>
  );
}
