import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { CountNotes } from '@/components/CountNotes';
import { UnsentStep } from '@/components/crm/UnsentStep';
import { HeadedList } from '@/components/kit/HeadedList';
import { Buttons, Section, Statuses, Words } from '@/components/kit/Parts';
import { SheetText } from '@/components/kit/Sheet';
import { ReadyWithoutSignal } from '@/components/ReadyWithoutSignal';
import { SectionHeader } from '@/components/SectionHeader';
import { showToast } from '@/components/Toast';
import { Button, Muted, Screen } from '@/components/ui';
import { useUnsentSteps } from '@/hooks/use-crm-steps';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useQueuedDocuments } from '@/hooks/use-queued-documents';
import { useWaitingCounts } from '@/hooks/use-waiting-counts';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useShops } from '@/hooks/use-shops';
import { useWaitingWork } from '@/hooks/use-waiting-work';
import { useWholeList } from '@/hooks/use-whole-list';
import { getApiErrorMessage } from '@/lib/api-error';
import { openNumbers, waitingWords, type CountEntry } from '@/lib/count-sheet';
import { crmSteps, sendStepAgain } from '@/lib/crm/send-steps';
import { stepTitle, type Step } from '@/lib/crm/steps';
import { useIsOnline } from '@/lib/network';
import { openNoticed } from '@/lib/open-ask-ai';
import { isUnsent, type OfflineOperation } from '@/lib/offline-queue';
import { waitingKeys } from '@/lib/query-keys';
import { correctionRoute, isReceipt, notSentLines, queuedAbout, queuedAs, queuedProblems, QUEUED_STATUS, queuedTitle, type NotSentLine } from '@/lib/queue-words';
import { elsewhereText, waitingText } from '@/lib/waiting-rules';
import { sendAllThatWaits } from '@/lib/waiting-work';
import { discardQueued, sendQueuedAgain, settleStuck } from '@/lib/warehouse-queue';

const OFFLINE = 'You are offline. What waits here is sent when the connection is back.';
const NOT_NOW = 'Could not send it now. It is still kept on this phone.';
const CONNECT_FIRST = 'An earlier send got no answer, so this may already be on the server. Connect, then try again.';
const NO_COMPANY = 'Saved by an earlier version for a shop that is not in this company. Open the company it was made in.';

const documentPage = (row: OfflineOperation, id: string) => `${row.path}/${id}` as Href;

/**
 * "Not sent yet": the receipts and issues that were entered on this phone, the numbers of stock counts, and what was done in the CRM. What waits, what was refused, and the
 * documents that have been sent lately. Work of another kind (lib/waiting-work) is counted on top, with the way to its own page. Above it all stands what
 * the phone has for work without a signal.
 */
export default function NotSentYetScreen() {
  const online = useIsOnline();
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const documents = useQueuedDocuments();
  const steps = useUnsentSteps();
  const counts = useWaitingCounts();
  const waiting = useWaitingWork();
  const rows = documents.data ?? [];
  const { shops } = useShopScope();
  // A shop that the person may not act in any more is named too. The server is asked only for that.
  const { data: listed } = useShops({ enabled: online && rows.some(({ shopId }) => !shops.some(({ id }) => id === shopId)) });
  const lines = notSentLines(rows, steps.data ?? [], counts.data ?? []);
  // With only some of them known, a list that is empty would say too much.
  const isKnown = lines.length > 0 || (documents.data !== undefined && steps.data !== undefined && counts.data !== undefined);
  const hasFailed = documents.isError || steps.isError || counts.isError;
  const reading = {
    data: isKnown ? lines : undefined,
    isError: hasFailed,
    isRefetchError: hasFailed && isKnown,
    error: documents.error ?? steps.error ?? counts.error,
    refetch: () => Promise.all([documents.refetch(), steps.refetch(), counts.refetch()]),
  };
  const list = useWholeList(reading, lines, ({ id }) => id);
  // Its pages are closed then, and nothing of it is sent.
  const isCrmClosed = useMobileConfig({ passive: true }).data?.modules?.crm?.usable === false;
  const isBusy = busy !== null;

  /** The words for a failure stand on top, and the row that was tapped can be far below them. */
  function fail(text: string) {
    setProblem(text);
    showToast(text, 'error', 4000);
  }

  /** Does one thing with what waits, with its words for a failure. */
  async function run(what: string, action: () => Promise<unknown>) {
    setBusy(what);
    setProblem('');
    try {
      await action();
    } catch (error) {
      fail(online ? getApiErrorMessage(error, NOT_NOW) : OFFLINE);
    } finally {
      await reading.refetch();
      setBusy(null);
    }
  }
  const sendAll = () => run('all', sendAllThatWaits);

  /**
   * Before a refused document is changed or deleted: whether the server holds it after all. True when
   * it may be touched.
   */
  async function isFree(row: OfflineOperation): Promise<boolean> {
    try {
      const saved = await settleStuck(row);
      if (!saved) return true;
      showToast('It had been saved after all.');
      router.push(documentPage(row, saved));
    } catch {
      fail(CONNECT_FIRST);
    }
    return false;
  }

  const correct = (row: OfflineOperation) =>
    run(row.id, async () => {
      if (await isFree(row)) router.push(correctionRoute(row) as Href);
    });

  async function removeDocument(row: OfflineOperation) {
    const isSure = await confirmAction({ title: `Delete this ${isReceipt(row) ? 'goods receipt' : 'goods issue'}?`, message: 'It was not accepted, so nothing was saved. It will not be sent.', confirmLabel: 'Delete', tone: 'danger', icon: 'trash-outline' });
    if (!isSure) return;
    await run(row.id, async () => {
      if (await isFree(row)) await discardQueued(row.id);
    });
  }

  async function removeStep(step: Step) {
    const isSure = await confirmAction({ title: 'Delete this?', message: `${stepTitle(step)}. ${step.unanswered ? 'The server may have it already: look there first.' : 'It is not saved anywhere else.'}`, confirmLabel: 'Delete', tone: 'danger', icon: 'trash-outline' });
    if (isSure) await run(step.id, () => crmSteps.removeWhere(({ id }) => id === step.id));
  }

  function renderDocument(row: OfflineOperation) {
    const as = queuedAs(row);
    const { id, documentId, refusal } = row;
    // An earlier version did not note the company: until the shop is found here, it is left alone.
    const isOfThisCompany = Boolean(row.companyId);
    return (
      <Section>
        <Words tone="strong">{queuedTitle(row)}</Words>
        <Words tone="muted">{queuedAbout(row, shops, listed)}</Words>
        <Statuses statuses={[QUEUED_STATUS[as]]} />
        {queuedProblems(row).map((text) => <SheetText key={text} tone="problem">{text}</SheetText>)}
        {refusal?.reference ? <Muted>{`Reference: ${refusal.reference}`}</Muted> : null}
        {!isOfThisCompany && isUnsent(row) ? <Muted>{NO_COMPANY}</Muted> : null}
        {as === 'fix' && isOfThisCompany ? (
          <Buttons>
            <Button label="Open and correct" size="sm" fullWidth={false} onPress={() => void correct(row)} disabled={isBusy} />
            <Button label="Send again" variant="secondary" size="sm" fullWidth={false} onPress={() => void run(id, () => sendQueuedAgain(row))} loading={busy === id} disabled={isBusy} />
            <Button label="Delete" variant="ghost" size="sm" fullWidth={false} onPress={() => void removeDocument(row)} disabled={isBusy} />
          </Buttons>
        ) : null}
        {documentId && as !== 'deleted' ? (
          <Buttons>
            <Button label={as === 'draft' ? 'Open the draft' : 'Open'} variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Open ${queuedTitle(row)}`} onPress={() => router.push(documentPage(row, documentId))} />
          </Buttons>
        ) : null}
      </Section>
    );
  }

  function renderCount(entry: CountEntry) {
    const { countId, number, title } = entry;
    const waiting = openNumbers(entry).length;
    return (
      <Section>
        <Words tone="strong">{`${number} · ${title}`}</Words>
        {waiting > 0 ? <Words tone="muted">{waitingWords(waiting)}</Words> : null}
        <CountNotes entry={entry} />
        <Buttons>
          <Button label="Open the count" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Open the count ${number}`} onPress={() => router.push(`/stock-count/${countId}` as Href)} />
        </Buttons>
      </Section>
    );
  }

  function renderLine(line: NotSentLine) {
    if (line.kind === 'title') return <SectionHeader title={line.id} />;
    if (line.kind === 'document') return renderDocument(line.row);
    if (line.kind === 'count') return renderCount(line.entry);
    const { step } = line;
    return <UnsentStep step={step} isClosed={isCrmClosed} canSend={online} isBusy={isBusy} isSending={busy === step.id} onSendAgain={() => void run(step.id, () => sendStepAgain(step.id))} onDelete={() => void removeStep(step)} />;
  }

  const here = waiting?.here ?? [];
  const summary = waiting ? waitingText(waiting) : null;
  const elsewhere = elsewhereText(waiting?.elsewhere ?? 0);
  return (
    <Screen style={styles.screen}>
      <HeadedList
        list={list}
        about="what waits on this phone"
        readAgain={waitingKeys.all}
        onPull={sendAll}
        empty={{ icon: 'cloud-done-outline', message: 'What you enter without a signal is listed here until it is sent.' }}
        renderItem={renderLine}
        head={
          <>
            <ReadyWithoutSignal />
            {summary ? <Words>{summary}</Words> : null}
            {isCrmClosed && steps.data?.length ? <Muted>What you did in the CRM waits here until the CRM is open to you again.</Muted> : null}
            {elsewhere ? <Muted>{elsewhere}</Muted> : null}
            {problem ? <SheetText tone="problem">{problem}</SheetText> : null}
            {here.map(({ id, page }) => (page ? <Button key={id} label={page.label} variant="secondary" onPress={() => openNoticed(page.route)} /> : null))}
            {here.length > 0 ? <Button label="Send now" icon="sync" onPress={() => void sendAll()} loading={busy === 'all'} disabled={isBusy} /> : null}
          </>
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
