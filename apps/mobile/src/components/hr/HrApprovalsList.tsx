import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { confirmAction } from '@/components/ConfirmSheet';
import { HrAnswerSheet } from '@/components/hr/HrAnswerSheet';
import { HrApprovalCard } from '@/components/hr/HrApprovalCard';
import { HrCorrectSheet } from '@/components/hr/HrCorrectSheet';
import { HrExtraSheet } from '@/components/hr/HrExtraSheets';
import { HrLeaveAnswerSheet } from '@/components/hr/HrLeaveAnswerSheet';
import { HrListTools } from '@/components/hr/HrListTools';
import { HrManyAnswerSheet } from '@/components/hr/HrManyAnswerSheet';
import { HrRefusalSheet } from '@/components/hr/HrRefusalSheet';
import { PagedList } from '@/components/PagedList';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { answersBy, type HrSender } from '@/hooks/use-hr-answers';
import { useHrExport } from '@/hooks/use-hr-export';
import { useHrRefusals, useRest } from '@/hooks/use-hr-refusals';
import type { PagedList as PagedListState } from '@/hooks/use-paged-list';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { answerRequest, confirmEndRequest, phoneRequest, type HrRequest } from '@/lib/hr/answer-request';
import { answerDone, phoneQuestion } from '@/lib/hr/answer-text';
import { lineKey, type HrApproval, type HrApprovalsAsked } from '@/lib/hr/approval-line';
import { lineName } from '@/lib/hr/approval-text';
import { openFile } from '@/lib/hr/approvals-export';
import { extraAskOf, type ExtraAsk } from '@/lib/hr/extra-steps';
import { linePage } from '@/lib/hr/hr-pages';
import { websitePath, type LineAction, type PhoneStep } from '@/lib/hr/line-actions';
import { openHrWebsite } from '@/lib/hr/open-page';
import { saveProblem } from '@/lib/hr/save-problem';
import { canGoTogether, MOST_TOGETHER, togetherOf } from '@/lib/hr/together';
import { colors, spacing, typography } from '@/theme';

/** The window over the list. It keeps the lines it was opened with, also when the list is read again meanwhile. */
type Asking =
  | { what: 'ANSWER'; line: HrApproval; yes: boolean }
  | { what: 'MANY'; lines: HrApproval[]; yes: boolean }
  | { what: 'TIMES'; line: HrApproval; date: string }
  | { what: 'EXTRA'; line: HrApproval; ask: ExtraAsk };

type Props = {
  /** MANAGERS: what a manager has to answer, and HR can decide too. */
  tab: 'WAITING' | 'MANAGERS';
  list: PagedListState<HrApproval>;
  asked: HrApprovalsAsked;
  /** Of the page and not of this list: what is under way stays so when another list is chosen. */
  sender: HrSender;
  /** The company has extra time and work on holidays here. */
  hasExtra: boolean;
  onShowAll: () => void;
};

/** What waits for HR or for managers, with every answer that this app can give, one by one and many at once. */
export function HrApprovalsList({ tab, list, asked, sender, hasExtra, onShowAll }: Props) {
  const answers = answersBy(sender);
  const readOnly = useReadOnlyPlan();
  const insets = useSafeAreaInsets();
  const { exporting, share } = useHrExport();
  const { rest, isResting } = useRest(list.rows);
  const { refusal, refuse, next } = useHrRefusals('Approvals');
  const [asking, setAsking] = useState<Asking | null>(null);
  /** The names (lineKey) of the lines that are chosen. */
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const isOfManagers = tab === 'MANAGERS';
  const together = readOnly ? null : togetherOf(asked.kind);
  const candidates = together ? list.rows.filter(canGoTogether) : [];
  const chosen = candidates.filter((line) => selected.has(lineKey(line)));
  const tooMany = chosen.length > MOST_TOGETHER;
  const hint = readOnly
    ? isOfManagers ? 'Your workspace is read-only, so nothing here can be answered.' : 'Your workspace is read-only. Only a new phone can still be signed out.'
    : together ? 'Choose lines to decide many at once. A line without a check box is decided by itself.'
    : asked.kind ? 'These are decided one by one.' : `To decide many at once, choose one kind, such as Corrections or ${isOfManagers ? 'Leave' : 'Check-ins'}.`;

  async function send(line: HrApproval, request: HrRequest, done: string) {
    try {
      const result = await answers.send(line, request);
      if (!result) return;
      if (result.problem === null) showToast(done);
      else refuse(lineName(line), result.problem);
    } catch (error) {
      refuse(lineName(line), saveProblem(error).window);
    }
  }

  async function answerPhone(line: HrApproval, step: PhoneStep) {
    const question = phoneQuestion(line, step);
    if (!question) return;
    const { title, message, label, done } = question;
    const isSure = await confirmAction({ title, message, confirmLabel: label, cancelLabel: 'Go back', tone: step === 'sign-out' ? 'danger' : 'primary', icon: 'phone-portrait-outline' });
    rest();
    if (isSure) await send(line, phoneRequest(line, step), done);
  }

  function open(line: HrApproval) {
    const page = linePage(line);
    if (page) router.push(page.href);
  }

  function act(line: HrApproval, action: LineAction) {
    switch (action.do) {
      case 'ANSWER':
        return setAsking({ what: 'ANSWER', line, yes: action.yes });
      case 'SEND':
        if (isResting()) return;
        return void (line.kind === 'CHECK_OUT' ? send(line, confirmEndRequest(line), 'Time confirmed') : send(line, answerRequest(line, true), answerDone(line, true, { after: null })));
      case 'PHONE':
        return void answerPhone(line, action.step);
      case 'TIMES':
        return line.date ? setAsking({ what: 'TIMES', line, date: line.date }) : undefined;
      case 'EXTRA': {
        const ask = extraAskOf(line, action.step);
        return ask ? setAsking({ what: 'EXTRA', line, ask }) : undefined;
      }
      case 'DAY':
        return open(line);
      case 'WEBSITE':
        return openHrWebsite(websitePath(line));
    }
  }

  const choose = (line: HrApproval, isChosen: boolean) =>
    setSelected((now) => {
      const after = new Set(now);
      if (isChosen) after.add(lineKey(line));
      else after.delete(lineKey(line));
      return after;
    });
  const clear = () => setSelected(new Set());
  function close() {
    rest();
    setAsking(null);
  }

  return (
    <>
      <PagedList
        list={list}
        header={list.view === 'rows' ? (
          <HrListTools hint={hint} exporting={exporting} onExport={() => void share(tab, asked, (lines, today) => openFile(tab, lines, { today, hasExtra }))}>
            {candidates.length > 0 && chosen.length < candidates.length ? <Button label="Choose all" variant="ghost" size="sm" fullWidth={false} accessibilityLabel="Choose all that can be decided together" onPress={() => setSelected(new Set(candidates.map(lineKey)))} /> : null}
          </HrListTools>
        ) : undefined}
        failedMessage={isOfManagers ? 'Could not load what managers have.' : 'Could not load what waits.'}
        // The buttons of the last line stay clear of the navigation bar of the phone.
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xl }]}
        empty={
          asked.kind || asked.shopId || asked.forOwner
            ? { icon: 'filter-outline', title: 'Nothing of this waits', message: 'Choose another kind or another shop, or show everything.', actionLabel: 'Show everything', onAction: onShowAll }
            : isOfManagers
              ? { icon: 'checkmark-circle-outline', title: 'No manager has a request', message: 'What nobody answers in time goes on to HR, and then stands under Waiting.' }
              : { icon: 'checkmark-circle-outline', title: 'Nothing waits for you', message: 'New requests and to-dos appear here.' }
        }
        renderItem={(line) => (
          <HrApprovalCard
            line={line}
            readOnly={readOnly}
            busy={answers.isBusy(line)}
            choice={together && canGoTogether(line) ? { chosen: selected.has(lineKey(line)), label: `Choose: ${lineName(line)}`, onChange: (isChosen) => choose(line, isChosen) } : null}
            onOpen={() => open(line)}
            onAction={(action) => act(line, action)}
          />
        )}
      />
      {together && chosen.length > 0 ? (
        <View style={[styles.bar, { paddingBottom: insets.bottom + spacing.md }]}>
          <Text style={styles.count} accessibilityLiveRegion="polite">{`${chosen.length} selected${tooMany ? `. Choose at most ${MOST_TOGETHER} at a time.` : ''}`}</Text>
          <Button label="Clear" variant="ghost" size="sm" fullWidth={false} accessibilityLabel="Clear what is selected" onPress={clear} />
          {together.no ? <Button label={`Reject ${chosen.length}`} variant="secondary" size="sm" fullWidth={false} disabled={tooMany} onPress={() => setAsking({ what: 'MANY', lines: chosen, yes: false })} /> : null}
          <Button label={`${together.yes} ${chosen.length}`} size="sm" fullWidth={false} disabled={tooMany} onPress={() => setAsking({ what: 'MANY', lines: chosen, yes: true })} />
        </View>
      ) : null}

      {asking?.what === 'ANSWER' ? (
        asking.line.kind === 'LEAVE'
          ? <HrLeaveAnswerSheet id={asking.line.id} name={asking.line.name} yes={asking.yes} answers={answers} onClose={close} />
          : <HrAnswerSheet line={asking.line} yes={asking.yes} answers={answers} onClose={close} />
      ) : null}
      {asking?.what === 'MANY' ? <HrManyAnswerSheet lines={asking.lines} yes={asking.yes} answers={answers} onDone={clear} onClose={close} /> : null}
      {asking?.what === 'TIMES' ? <HrCorrectSheet kind="TIMES" about={lineName(asking.line)} day={{ employeeId: asking.line.employeeId, date: asking.date }} known={asking.line.day} sendAs={lineKey(asking.line)} sender={sender} onClose={close} /> : null}
      {asking?.what === 'EXTRA' ? <HrExtraSheet ask={asking.ask} sendAs={lineKey(asking.line)} sender={sender} onClose={close} /> : null}
      {/* After the window that is open, or what is typed there would be lost. */}
      {refusal && !asking ? <HrRefusalSheet refusal={refusal} onClose={() => { rest(); next(); }} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.sm },
  bar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
    // To both edges of the page.
    marginHorizontal: -spacing.base,
    paddingHorizontal: spacing.base,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.card,
  },
  count: { flexGrow: 1, flexShrink: 1, flexBasis: 90, fontSize: typography.size.base, fontWeight: '600', color: colors.text },
});
