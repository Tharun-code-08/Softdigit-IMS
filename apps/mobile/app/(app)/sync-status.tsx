import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { HeadedList } from '@/components/kit/HeadedList';
import { Buttons, Section, Statuses, Words } from '@/components/kit/Parts';
import { SheetText } from '@/components/kit/Sheet';
import { showToast } from '@/components/Toast';
import { Button, Muted, Screen } from '@/components/ui';
import { useStepsElsewhere, useUnsentSteps } from '@/hooks/use-crm-steps';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useQueuedDocuments } from '@/hooks/use-queued-documents';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useShops } from '@/hooks/use-shops';
import { useWholeList } from '@/hooks/use-whole-list';
import { getApiErrorMessage } from '@/lib/api-error';
import { useIsOnline } from '@/lib/network';
import { isUnsent, type OfflineOperation } from '@/lib/offline-queue';
import { correctionRoute, elsewhereText, inOrder, isReceipt, queuedAbout, queuedAs, queuedProblems, QUEUED_STATUS, queuedTitle, waitingText } from '@/lib/queue-words';
import { sendAllThatWaits } from '@/lib/send-waiting';
import { discardQueued, sendQueuedAgain, settleStuck } from '@/lib/warehouse-queue';

const OFFLINE = 'You are offline. What waits here is sent when the connection is back.';
const CONNECT_FIRST = 'An earlier send got no answer, so this may already be on the server. Connect, then try again.';
const NO_COMPANY = 'Saved by an earlier version for a shop that is not in this company. Open the company it was made in.';

const documentPage = (row: OfflineOperation, id: string) => `${row.path}/${id}` as Href;

/** The receipts and issues that were entered on this phone: what waits, what was refused, and what has been sent. What was done in the CRM has a page of its own. */
export default function SyncStatusScreen() {
  const online = useIsOnline();
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const query = useQueuedDocuments();
  const rows = inOrder(query.data?.rows ?? []);
  const { shops } = useShopScope();
  // A shop that the person may not act in any more is named too. The server is asked only for that.
  const { data: listed } = useShops({ enabled: online && rows.some(({ shopId }) => !shops.some(({ id }) => id === shopId)) });
  const list = useWholeList(query, rows, ({ id }) => id);
  const inCrm = useUnsentSteps().data;
  const steps = inCrm?.length ?? 0;
  const stepsInOthers = useStepsElsewhere();
  // Its pages are closed then, also the one with the list.
  const isCrmClosed = useMobileConfig({ passive: true }).data?.modules?.crm?.usable === false;

  /** The words for a failure stand on top, and the row that was tapped can be far below them. */
  function fail(text: string) {
    setProblem(text);
    showToast(text, 'error', 4000);
  }

  /** Runs one action on the queue, with its words for a failure. */
  async function run(what: string, action: () => Promise<unknown>) {
    setBusy(what);
    setProblem('');
    try {
      await action();
    } catch (error) {
      fail(online ? getApiErrorMessage(error, 'Sync failed.') : OFFLINE);
    } finally {
      await query.refetch();
      setBusy(null);
    }
  }
  const sync = () => run('sync', sendAllThatWaits);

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

  async function remove(row: OfflineOperation) {
    const isSure = await confirmAction({ title: `Delete this ${isReceipt(row) ? 'goods receipt' : 'goods issue'}?`, message: 'It was not accepted, so nothing was saved. It will not be sent.', confirmLabel: 'Delete', tone: 'danger', icon: 'trash-outline' });
    if (!isSure) return;
    await run(row.id, async () => {
      if (await isFree(row)) await discardQueued(row.id);
    });
  }

  function renderRow(row: OfflineOperation) {
    const as = queuedAs(row);
    const { id, documentId, refusal } = row;
    const isBusy = busy !== null;
    // An earlier version did not note the company: until the shop is found here, it is left alone.
    const isKnown = Boolean(row.companyId);
    return (
      <Section>
        <Words tone="strong">{queuedTitle(row)}</Words>
        <Words tone="muted">{queuedAbout(row, shops, listed)}</Words>
        <Statuses statuses={[QUEUED_STATUS[as]]} />
        {queuedProblems(row).map((text) => <SheetText key={text} tone="problem">{text}</SheetText>)}
        {refusal?.reference ? <Muted>{`Reference: ${refusal.reference}`}</Muted> : null}
        {!isKnown && isUnsent(row) ? <Muted>{NO_COMPANY}</Muted> : null}
        {as === 'fix' && isKnown ? (
          <Buttons>
            <Button label="Open and correct" size="sm" fullWidth={false} onPress={() => void correct(row)} disabled={isBusy} />
            <Button label="Send again" variant="secondary" size="sm" fullWidth={false} onPress={() => void run(id, () => sendQueuedAgain(row))} loading={busy === id} disabled={isBusy} />
            <Button label="Delete" variant="ghost" size="sm" fullWidth={false} onPress={() => void remove(row)} disabled={isBusy} />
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

  const elsewhere = elsewhereText((query.data?.elsewhere ?? 0) + stepsInOthers);
  return (
    <Screen style={styles.screen}>
      <HeadedList
        list={list}
        about="what waits on this phone"
        readAgain={['warehouse-sync']}
        onPull={sync}
        empty={{ icon: 'cloud-done-outline', message: 'No receipts or issues have been queued on this device.' }}
        renderItem={renderRow}
        head={
          <>
            {/* Not before both are known: it would say that everything has been sent. */}
            {query.data && inCrm ? <Words>{waitingText(rows.filter(isUnsent).length, steps)}</Words> : null}
            {steps === 0 ? null : isCrmClosed ? <Muted>What you did in the CRM waits here until the CRM is open to you again.</Muted> : (
              <Button label="Show what waits in the CRM" variant="secondary" onPress={() => router.push('/crm/unsent' as Href)} />
            )}
            {elsewhere ? <Muted>{elsewhere}</Muted> : null}
            {problem ? <SheetText tone="problem">{problem}</SheetText> : null}
            <Button label="Sync now" icon="sync" onPress={() => void sync()} loading={busy === 'sync'} disabled={busy !== null} />
          </>
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
