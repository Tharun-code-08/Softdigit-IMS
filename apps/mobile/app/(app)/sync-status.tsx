import { useState } from 'react';
import { Alert, FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Screen, Title, Button, Card, Muted, Subtitle, Badge, EmptyState, type Tone } from '@/components/ui';
import { confirmAlert } from '@/components/ConfirmSheet';
import { showToast } from '@/components/Toast';
import { useQueuedDocuments } from '@/hooks/use-queued-documents';
import { discardQueued, sendQueuedAgain, settleStuck, syncWarehouseQueue } from '@/lib/warehouse-queue';
import { useIsOnline } from '@/lib/network';
import type { OfflineOperation } from '@/lib/offline-queue';
import { formatDate } from '@/lib/format';
import { colors, spacing } from '@/theme';
import { getApiErrorMessage } from '@/lib/api-error';

type Shown = 'fix' | 'waiting' | 'draft' | 'sent' | 'deleted';

const LABEL: Record<Shown, { label: string; tone: Tone }> = {
  fix: { label: 'Needs fixing', tone: 'danger' },
  waiting: { label: 'Waiting to send', tone: 'warning' },
  draft: { label: 'Saved as draft', tone: 'warning' },
  sent: { label: 'Sent', tone: 'success' },
  deleted: { label: 'Deleted', tone: 'default' },
};
// Unfinished work first, in the order it was entered.
const ORDER: Shown[] = ['fix', 'waiting', 'draft', 'sent', 'deleted'];

function shownAs(row: OfflineOperation): Shown {
  if (row.discardedAt) return 'deleted';
  if (row.state === 'conflict') return 'fix';
  if (row.state === 'pending') return 'waiting';
  return row.postError ? 'draft' : 'sent';
}

const isReceipt = (row: OfflineOperation) => row.path === '/goods-receipts';

function describe(row: OfflineOperation): { title: string; detail: string } {
  const kind = isReceipt(row) ? 'Goods receipt' : 'Goods issue';
  const payload = row.payload as { items?: unknown[]; supplierName?: string; issueType?: string; issueReason?: string };
  const lines = Array.isArray(payload.items) ? payload.items.length : 0;
  const who = payload.supplierName ?? payload.issueType ?? payload.issueReason ?? '';
  const result = row.result as { data?: { grNumber?: string; giNumber?: string }; grNumber?: string; giNumber?: string } | undefined;
  const number = row.documentNumber ?? result?.data?.grNumber ?? result?.data?.giNumber ?? result?.grNumber ?? result?.giNumber;
  return {
    title: number ? `${kind} ${number}` : kind,
    detail: [who, `${lines} line${lines === 1 ? '' : 's'}`, row.savedAt ? formatDate(row.savedAt) : ''].filter(Boolean).join(' · '),
  };
}

/** The form that corrects a refused document. */
function correctionPage(row: OfflineOperation): Href {
  if (!isReceipt(row)) return `/goods-issues/new?queued=${encodeURIComponent(row.id)}` as Href;
  const order = (row.payload as { purchaseOrderId?: string }).purchaseOrderId;
  return `/goods-receipts/new?queued=${encodeURIComponent(row.id)}${order ? `&poId=${encodeURIComponent(order)}` : ''}` as Href;
}

const documentPage = (row: OfflineOperation, id: string): Href => `${row.path}/${id}` as Href;

export default function SyncStatus() {
  const online = useIsOnline();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const query = useQueuedDocuments();

  /** Runs one action on the queue, with its words for a failure. */
  async function run(what: string, action: () => Promise<unknown>) {
    setBusy(what);
    try {
      setError('');
      await action();
    } catch (err) {
      setError(online ? getApiErrorMessage(err, 'Sync failed.') : 'You are offline. Queued documents will be sent when the connection is back.');
    } finally {
      await query.refetch();
      setBusy(null);
    }
  }

  /**
   * Before a refused document is changed or deleted: whether the server holds it after all. True when
   * it may be touched.
   */
  async function free(row: OfflineOperation): Promise<boolean> {
    try {
      const saved = await settleStuck(row);
      if (!saved) return true;
      showToast('It had been saved after all.');
      router.push(documentPage(row, saved));
    } catch {
      Alert.alert('Connect first', 'An earlier send got no answer, so this may already be on the server. Connect, then try again.');
    }
    return false;
  }

  const correct = (row: OfflineOperation) =>
    run(row.id, async () => {
      if (await free(row)) router.push(correctionPage(row));
    });

  const remove = (row: OfflineOperation) =>
    confirmAlert('Delete this document?', 'It was not accepted, so nothing was saved. It will not be sent.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          void run(row.id, async () => {
            if (await free(row)) await discardQueued(row.id);
          }),
      },
    ]);

  const rows = [...(query.data?.rows ?? [])].sort((a, b) => ORDER.indexOf(shownAs(a)) - ORDER.indexOf(shownAs(b)));
  const waiting = rows.filter((row) => row.state !== 'done').length;
  const elsewhere = query.data?.elsewhere ?? 0;

  return (
    <Screen style={styles.screen}>
      <Title>Warehouse sync</Title>
      <Muted style={styles.summary}>
        {waiting === 0 ? 'Everything entered on this device for this company has been sent.' : `${waiting} document${waiting === 1 ? '' : 's'} not sent yet.`}
      </Muted>
      {elsewhere ? <Muted style={styles.summary}>{`${elsewhere} more ${elsewhere === 1 ? 'is' : 'are'} waiting in another company. Switch to it to send ${elsewhere === 1 ? 'it' : 'them'}.`}</Muted> : null}
      {error ? <Muted style={styles.error}>{error}</Muted> : null}
      <Button label="Sync now" onPress={() => void run('sync', syncWarehouseQueue)} loading={busy === 'sync'} disabled={busy !== null} />
      <FlatList
        data={rows}
        keyExtractor={(row) => row.id}
        refreshControl={<RefreshControl refreshing={busy === 'sync'} onRefresh={() => void run('sync', syncWarehouseQueue)} />}
        ListEmptyComponent={<EmptyState icon="cloud-done-outline" message="No receipts or issues have been queued on this device." />}
        renderItem={({ item }) => {
          const { title, detail } = describe(item);
          const as = shownAs(item);
          const reason = as === 'draft' ? item.postError : item.state !== 'done' ? item.error : undefined;
          const fields = as === 'fix' ? Object.values(item.refusal?.fields ?? {}).filter((message) => message !== reason).slice(0, 5) : [];
          // An earlier version did not note the company: until the shop is found here, it is left alone.
          const known = !!item.companyId;
          return (
            <Card>
              <View style={styles.rowHeader}>
                <Subtitle style={styles.rowTitle}>{title}</Subtitle>
                <Badge label={LABEL[as].label} tone={LABEL[as].tone} />
              </View>
              {detail ? <Muted>{detail}</Muted> : null}
              {reason ? <Muted style={styles.error}>{reason}</Muted> : null}
              {fields.map((message) => (
                <Muted key={message} style={styles.error}>{`• ${message}`}</Muted>
              ))}
              {item.refusal?.reference ? <Muted>{`Reference: ${item.refusal.reference}`}</Muted> : null}
              {!known && item.state !== 'done' ? <Muted>Saved by an earlier version for a shop that is not in this company. Open the company it was made in.</Muted> : null}
              {as === 'fix' && known ? (
                <View style={styles.actions}>
                  <Button label="Open and correct" size="sm" onPress={() => void correct(item)} disabled={busy !== null} />
                  <Button label="Send again" variant="secondary" size="sm" onPress={() => void run(item.id, () => sendQueuedAgain(item))} loading={busy === item.id} disabled={busy !== null} />
                  <Button label="Delete" variant="ghost" size="sm" onPress={() => remove(item)} disabled={busy !== null} />
                </View>
              ) : null}
              {item.documentId && as !== 'deleted' ? (
                <Button label={as === 'draft' ? 'Open the draft' : 'Open'} variant="ghost" size="sm" onPress={() => router.push(documentPage(item, item.documentId!))} />
              ) : null}
            </Card>
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  summary: { marginBottom: spacing.sm },
  error: { color: colors.danger, marginVertical: spacing.xs },
  rowHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  rowTitle: { flex: 1 },
  actions: { gap: spacing.xs, marginTop: spacing.sm },
});
