import { useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getWebOrigin } from '@/api/client';
import { confirmAction } from '@/components/ConfirmSheet';
import { HrAnswerSheet } from '@/components/hr/HrAnswerSheet';
import { HrApprovalCard } from '@/components/hr/HrApprovalCard';
import { HrLeaveAnswerSheet } from '@/components/hr/HrLeaveAnswerSheet';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { PagedList } from '@/components/PagedList';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useHrAnswers } from '@/hooks/use-hr-answers';
import type { PagedList as PagedListState } from '@/hooks/use-paged-list';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { answerRequest, confirmEndRequest, phoneRequest, type AnswerRequest } from '@/lib/hr/answer-request';
import { answerDone, phoneQuestion } from '@/lib/hr/answer-text';
import type { HrApproval } from '@/lib/hr/approval-line';
import { lineName } from '@/lib/hr/approval-text';
import { websitePath, type LineAction, type PhoneStep } from '@/lib/hr/line-actions';
import { saveProblem } from '@/lib/hr/save-problem';
import { spacing } from '@/theme';

/** How long the buttons that send at once rest after the rows have moved, or after a window over them has closed. */
const REST_MS = 500;
/** Long enough to read a refusal on another page. */
const REFUSAL_MS = 8_000;

type Asking = { line: HrApproval; yes: boolean };
type NotDone = { line: HrApproval; problem: string };

/** What waits for HR, with the answers that this app can give and the windows for them. */
export function HrApprovalsList({ list, filtered, onShowAll }: { list: PagedListState<HrApproval>; /** Only a part is shown: a kind, a shop, or what waits for the Owner alone. */ filtered: boolean; onShowAll: () => void }) {
  const answers = useHrAnswers();
  const readOnly = useReadOnlyPlan();
  const insets = useSafeAreaInsets();
  /** The window over the list. It keeps the line it was opened with, also when the list is read again meanwhile. */
  const [asking, setAsking] = useState<Asking | null>(null);
  /** Answers sent from the list that were refused, each with the words of the server. */
  const [notDone, setNotDone] = useState<NotDone[]>([]);

  // A finger that is already on its way would hit the button of another person: the rows close up when one goes, and they
  // lie right under the buttons of a window that closes.
  const movedAt = useRef(0);
  const rest = () => {
    movedAt.current = Date.now();
  };
  useEffect(() => {
    movedAt.current = Date.now();
  }, [list.rows]);

  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  /** Whoever has left the page meanwhile is told too, or they would take it for done. */
  function refuse(line: HrApproval, problem: string) {
    if (isHere.current) setNotDone((now) => [...now, { line, problem }]);
    else showToast(`Approvals: ${problem}`, 'error', REFUSAL_MS);
  }

  async function send(line: HrApproval, request: AnswerRequest, done: string) {
    try {
      const result = await answers.send(line, request);
      if (!result) return;
      const { problem } = result;
      if (problem === null) showToast(done);
      else refuse(line, problem);
    } catch (error) {
      refuse(line, saveProblem(error).window);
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

  function act(line: HrApproval, action: LineAction) {
    switch (action.do) {
      case 'ANSWER':
        return setAsking({ line, yes: action.yes });
      case 'SEND':
        if (Date.now() - movedAt.current < REST_MS) return;
        return void (line.kind === 'CHECK_OUT' ? send(line, confirmEndRequest(line), 'Time confirmed') : send(line, answerRequest(line, true), answerDone(line, true, { after: null })));
      case 'PHONE':
        return void answerPhone(line, action.step);
      case 'WEBSITE':
        return void Linking.openURL(`${getWebOrigin()}${websitePath(line)}`).catch(() => undefined);
    }
  }

  const AnswerSheet = asking?.line.kind === 'LEAVE' ? HrLeaveAnswerSheet : HrAnswerSheet;
  const [refusal] = notDone;
  function closeRefusal() {
    rest();
    setNotDone((now) => now.slice(1));
  }
  function closeAnswer() {
    rest();
    setAsking(null);
  }

  return (
    <>
      <PagedList
        list={list}
        failedMessage="Could not load what waits."
        // The buttons of the last line stay clear of the navigation bar of the phone.
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xl }]}
        empty={
          filtered
            ? { icon: 'filter-outline', title: 'Nothing of this waits', message: 'Choose another kind or another shop, or show everything.', actionLabel: 'Show everything', onAction: onShowAll }
            : { icon: 'checkmark-circle-outline', title: 'Nothing waits for you', message: 'New requests and to-dos appear here.' }
        }
        renderItem={(line) => <HrApprovalCard line={line} readOnly={readOnly} busy={answers.isBusy(line)} onAction={(action) => act(line, action)} />}
      />
      {asking ? <AnswerSheet line={asking.line} yes={asking.yes} answers={answers} onClose={closeAnswer} /> : null}
      {/* After the window that is open, or what is typed there would be lost. */}
      {refusal && !asking ? (
        <HrSheet title="Look at this again" subtitle={lineName(refusal.line)} onClose={closeRefusal} footer={<Button label="Close" size="sm" onPress={closeRefusal} />}>
          <HrSheetText tone="problem">{refusal.problem}</HrSheetText>
        </HrSheet>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({ list: { gap: spacing.sm } });
