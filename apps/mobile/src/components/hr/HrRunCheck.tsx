import { useState, type ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { HrHeadedList } from '@/components/hr/HrHeadedList';
import { HrNames } from '@/components/hr/HrLinks';
import { HrButtons, HrLocked, HrSection, HrText } from '@/components/hr/HrParts';
import { HrRunBar, HrTick } from '@/components/hr/HrRunParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Badge, Button, Card } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useRunCheck } from '@/hooks/use-hr-pay-runs';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { useWholeList } from '@/hooks/use-whole-list';
import { approvalWords, booksBefore, checkRows, isForOwner, isMonthClose, limitsOf, NOT_TOLD, WHO_CLOSES, whoOf, whyNotSend, type CheckRow } from '@/lib/hr/check-text';
import { hrKeys } from '@/lib/hr/hr-keys';
import { employeePath, hrRouteFor } from '@/lib/hr/hr-links';
import { openHrAddress } from '@/lib/hr/open-page';
import { rupees } from '@/lib/hr/payroll-format';
import { checkIn, LIST_CHANGED, reviewRequest, SENDING, stepProblem } from '@/lib/hr/run-requests';
import { afterRefusal, changeTicks, ticksOf, useRunTicks, withTick, type Ticks } from '@/lib/hr/run-ticks';
import type { Finding, FullRun } from '@/lib/hr/run-types';
import { may } from '@/lib/hr/run-view';
import { spacing } from '@/theme';

type Props = {
  run: FullRun;
  /** The run is as the server has it. */
  isFresh: boolean;
  isInFront: boolean;
  sender: HrSender;
  /** Above the points, and away with them. */
  head: ReactElement;
  /** In place of the own step: the draft has to be calculated first. */
  calculateBar: ReactElement | null;
  /** With the review that the points on the page belong to. `knowsBooks`: somebody has said that they know whose pay the books show. */
  onApprove: (shown: { reviewedAt: string; knowsBooks: boolean }) => void;
  onReturn: () => void;
  onNotice: (text: string) => void;
};

const rowId = ({ id }: CheckRow) => id;
/** In place of the points of a run in review that has none. */
const NO_POINTS = { icon: 'list-outline', message: 'No points are listed for this run.' } as const;

/** What has to be put right and looked at before a run goes on, and the step after it. The website's payroll/run/CheckPart. */
export function HrRunCheck({ run, isFresh, isInFront, sender, head, calculateBar, onApprove, onReturn, onNotice }: Props) {
  const { id, payslips, employeeCount, netTotal, employer, books, warning } = run;
  const queryClient = useQueryClient();
  const { holds, changePeople, answersApprovals } = useHrRights();
  const { changes, isOwnerOrHr, isOwn } = usePayRights();
  const { query, check, runs, difference, isReady, readBoth } = useRunCheck(run, isInFront);
  const ticks = useRunTicks((store) => ticksOf(store, run));
  /** The sentence about the books that was ticked. Another one has to be read first. */
  const [known, setKnown] = useState<string | null>(null);

  const isDraft = run.status === 'DRAFT';
  const hasPayslips = payslips.length > 0;
  const upToDate = check?.upToDate === true && !run.outOfDate;
  const busy = sender.isBusy(id);
  const mayGoOn = isReady && isFresh && !busy;

  // A draft. The server offers the review only for one that is up to date. Until then this person is told what comes first.
  const maySend = isDraft && (may(run, 'review', changes) || (changes && isOwnerOrHr && (!hasPayslips || !upToDate)));
  const why = check ? whyNotSend({ hasPayslips, upToDate, toFix: check.mustFix.length, open: check.lookAt.filter(({ hash }) => !ticks.ticked.has(hash)).length }) : '';
  // In review.
  const mayApprove = !isDraft && may(run, 'approve', changes);
  const mustKnow = books?.mustKnow ?? null;
  const knowsBooks = mustKnow !== null && known === mustKnow;
  const hasTotal = netTotal !== null && netTotal !== undefined;
  const reviewedAt = mayGoOn ? check?.reviewedAt : null;

  async function send() {
    if (!check || !mayGoOn || why) return;
    onNotice('');
    try {
      const sent = await sender.send<unknown>([id], reviewRequest(id, check));
      // Nothing was sent: it is under way already, by a second quick tap.
      if (sent) showToast('Sent for review');
    } catch (error) {
      const newest = checkIn(error);
      if (!newest) {
        onNotice(stepProblem(error, SENDING));
        return;
      }
      changeTicks(run, (now) => afterRefusal(now, check.lookAt));
      queryClient.setQueryData(hrKeys.payRunCheck(id), newest);
      onNotice(LIST_CHANGED);
    }
  }

  const list = useWholeList(query, check ? checkRows(check, isDraft) : [], rowId);
  const before = (
    <>
      {head}
      {mayApprove ? <HrText tone="strong">Before you say yes</HrText> : null}
      {difference === 'READING' ? <HrSheetText tone="info">The check is read again.</HrSheetText> : null}
      {difference === 'STAYS' ? (
        <View style={styles.part}>
          <HrSheetText tone="problem">The run and its check do not fit together. Somebody may be working on the run.</HrSheetText>
          <Button label="Try again" variant="secondary" size="sm" fullWidth={false} onPress={readBoth} />
        </View>
      ) : null}
      {check ? limitsOf(run, check, runs).map(({ tone, text }) => <HrSheetText key={text} tone={tone}>{text}</HrSheetText>) : null}
    </>
  );
  const changedPay = !isDraft && check?.since ? check.salaryChanged : [];
  const changedAfter = isDraft ? undefined : check?.changedAfterReview;
  const inBooks = mayApprove ? booksBefore(books) : null;
  const after = (
    <View style={styles.part}>
      {check && !(changePeople && holds('employee:private')) ? <HrLocked>{NOT_TOLD}</HrLocked> : null}
      {maySend && warning ? <HrSheetText tone="warning">{warning}</HrSheetText> : null}
      {isDraft && !isOwnerOrHr ? <HrLocked>Only the Owner or HR can send this run for review.</HrLocked> : null}
      {changedPay.length > 0 ? (
        <HrSection title="Pay changed since the last payroll">
          <HrNames list={{ count: changedPay.length, people: changedPay }} to={(person) => employeePath(person, 'salary')} />
          {/* An older server does not say whose change that is. */}
          {run.outOfDate && !changedAfter ? <HrText>What was changed after this review is not in these numbers.</HrText> : null}
        </HrSection>
      ) : null}
      {changedAfter && changedAfter.length > 0 ? (
        <HrSection title="Pay changed after this review, so it is not in these numbers">
          <HrNames list={{ count: changedAfter.length, people: changedAfter }} to={(person) => employeePath(person, 'salary')} />
        </HrSection>
      ) : null}
      {!isDraft && check ? (
        <HrSection>
          <DetailField label="People" value={employeeCount ?? payslips.length} />
          <DetailField label="Net pay" value={rupees(netTotal)} />
          <DetailField label="Paid by the company on top" value={rupees(employer?.total)} />
        </HrSection>
      ) : null}
      {inBooks ? <HrText tone="muted">{inBooks}</HrText> : null}
      {mayApprove && mustKnow ? (
        <>
          <HrSheetText tone="warning">{mustKnow}</HrSheetText>
          <HrTick label="I know that" isOn={knowsBooks} onChange={(isOn) => setKnown(isOn ? mustKnow : null)} />
        </>
      ) : null}
      {/* Sending back asks for no check, so it is there without one too. */}
      {mayApprove && may(run, 'return', changes) ? <HrButtons><Button label="Send back to draft" variant="secondary" size="sm" fullWidth={false} disabled={!isFresh || busy} onPress={onReturn} /></HrButtons> : null}
    </View>
  );

  return (
    <>
      <HrHeadedList
        list={list}
        about="the check of this run"
        head={before}
        readAgain={hrKeys.payRun(id)}
        empty={NO_POINTS}
        foot={after}
        renderItem={(row) => <Row row={row} ticks={ticks} mark={isDraft ? ticks.known : null} isOwn={isOwn} closesMonths={answersApprovals} onTick={maySend ? (hash, isOn) => changeTicks(run, (now) => withTick(now, hash, isOn)) : undefined} isBusy={busy} />}
      />
      {calculateBar}
      {maySend && !calculateBar ? (
        <HrRunBar words={why || 'The numbers cannot be changed while the run is in review.'}>
          <Button label="Send for review" loading={busy} disabled={!mayGoOn || why !== ''} onPress={() => void send()} />
        </HrRunBar>
      ) : null}
      {mayApprove ? (
        <HrRunBar words={approvalWords(run, mustKnow !== null && !knowsBooks)}>
          <Button label="Approve" loading={busy} disabled={!hasTotal || !reviewedAt || (mustKnow !== null && !knowsBooks)} onPress={() => (reviewedAt ? onApprove({ reviewedAt, knowsBooks }) : undefined)} />
        </HrRunBar>
      ) : null}
    </>
  );
}

type RowProps = {
  row: CheckRow;
  ticks: Ticks;
  /** What the list held when the server refused it: every other point is new. Null: nothing is marked. */
  mark: Ticks['known'];
  isOwn: (employeeId: string) => boolean;
  /** This person closes and opens months. */
  closesMonths: boolean;
  /** Left out: this person ticks nothing. */
  onTick?: (hash: string, isOn: boolean) => void;
  isBusy: boolean;
};
function Row({ row, ticks, mark, isOwn, closesMonths, onTick, isBusy }: RowProps) {
  if (row.row === 'title') {
    return (
      <View style={styles.title}>
        <HrText tone="strong">{row.title}</HrText>
        {row.none ? <HrText tone="muted">{row.none}</HrText> : null}
      </View>
    );
  }
  if (row.row === 'group') return <HrText tone="muted">{row.title}</HrText>;
  const { point, part } = row;
  const isLook = part === 'look';
  const forOthers = !isLook && isForOwner(point, isOwn) ? 'Only the Owner can put this right.' : !closesMonths && isMonthClose(point.link) ? WHO_CLOSES : null;
  return <Point point={point} forOthers={forOthers} isNew={isLook && mark !== null && !mark.has(point.hash)}>{isLook && onTick ? <HrTick label="Looked at" about={`${whoOf(point)}, ${point.text}`} isOn={ticks.ticked.has(point.hash)} disabled={isBusy} onChange={(isOn) => onTick(point.hash, isOn)} /> : null}</Point>;
}

function Point({ point, forOthers, isNew, children }: { point: Finding; /** Who puts it right, when this person does not. */ forOthers: string | null; isNew: boolean; children: ReactElement | null }) {
  const { text, link } = point;
  const name = whoOf(point);
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <View style={styles.name}><HrText tone="strong">{name}</HrText></View>
        {isNew ? <Badge label="New" tone="info" /> : null}
      </View>
      <HrText>{text}</HrText>
      {forOthers ? <HrText tone="muted">{forOthers}</HrText> : null}
      {link && !forOthers ? <Button label={hrRouteFor(link) ? 'Open' : 'Open on the website'} variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Open ${name}`} onPress={() => openHrAddress(link)} /> : null}
      {children}
    </Card>
  );
}

const styles = StyleSheet.create({
  part: { gap: spacing.md },
  title: { gap: spacing.xs, marginTop: spacing.sm },
  card: { gap: spacing.xs, marginBottom: 0 },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  name: { flexGrow: 1, flexShrink: 1, flexBasis: 140 },
});
