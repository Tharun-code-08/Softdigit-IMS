import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from '@/api/client';
import { confirmAction } from '@/components/ConfirmSheet';
import { ErrorState } from '@/components/ErrorState';
import { Button, Card, Input, KeyboardAvoider, Muted, Screen, Subtitle, colors } from '@/components/ui';
import { usePageEnd } from '@/hooks/use-page-end';
import { confirmTyped, requestedWords, toDeletionStatus, type DeletionStatus } from '@/lib/account-deletion';
import { unwrapData } from '@/lib/envelope';
import { describeError } from '@/lib/errors';
import { keptToHrApp } from '@/lib/hr/who';
import { spacing, typography } from '@/theme';
import { useAuthStore } from '@/store/authStore';
import { useAccessStore } from '@/store/accessStore';

const TEXT = {
  happens: 'What happens',
  kept: 'What is kept',
  closes: 'These workspaces are closed',
  leaves: 'You leave these workspaces',
  type: (word: string) => `Type ${word} to confirm`,
  send: 'Delete my account',
  cancelRequest: 'Keep my account',
  confirmTitle: 'Delete your account?',
  confirmMessage: (days: number) => `It is deleted after ${days} days. Until then you can change your mind here.`,
  unavailable: 'Your account cannot be deleted here.',
  loadFailed: 'Could not load this page.',
  failed: 'That did not go through. Try again.',
  fromOwn: 'This also closes a workspace of your own, so it is asked for from there. Open that workspace, then delete your account in Settings.',
};

const KEY = ['account-deletion'];

const fetchStatus = async (): Promise<DeletionStatus> => {
  const status = toDeletionStatus(unwrapData((await api.get('/me/account-deletion')).data));
  if (!status) throw new Error(TEXT.loadFailed);
  return status;
};

/** Asking for the account to be deleted, or taking that back. The server decides what it covers. */
export function AccountDeletion() {
  const end = usePageEnd();
  const client = useQueryClient();
  const query = useQuery({ queryKey: KEY, queryFn: fetchStatus, staleTime: 0, gcTime: 0 });
  const user = useAuthStore((s) => s.user);
  const staffCompanyId = useAccessStore((s) => s.staffCompanyId);
  const keptToHr = keptToHrApp(user, staffCompanyId);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (query.isPending) {
    return (
      <Screen>
        <ActivityIndicator color={colors.primary} />
      </Screen>
    );
  }
  if (!query.data) {
    return (
      <Screen>
        <ErrorState message={`${TEXT.loadFailed} ${describeError(query.error).message}`} onRetry={() => void query.refetch()} />
      </Screen>
    );
  }
  const status = query.data;
  // Closing a workspace asks "Confirm it's you", which a login kept to the HR app cannot do.
  const fromOwn = keptToHr && status.stepUpRequired;

  /** Sends, then reads what now stands: an answer that did not come back may still have counted. */
  async function change(send: () => Promise<{ data: unknown }>, wanted: (now: DeletionStatus) => boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await send();
      const answer = toDeletionStatus(unwrapData(res.data));
      if (answer) client.setQueryData(KEY, answer);
      else await query.refetch();
      setTyped('');
    } catch (err) {
      const now = await fetchStatus().catch(() => null);
      if (now) client.setQueryData(KEY, now);
      if (!now || !wanted(now)) setError(describeError(err, TEXT.failed).message);
    } finally {
      setBusy(false);
    }
  }

  async function askToDelete() {
    const sure = await confirmAction({
      title: TEXT.confirmTitle,
      message: TEXT.confirmMessage(status.waitDays),
      confirmLabel: TEXT.send,
      tone: 'danger',
    });
    if (!sure) return;
    await change(
      () => api.post('/me/account-deletion', { confirm: status.confirmWord }),
      (now) => !!now.request,
    );
  }

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView contentContainerStyle={[styles.body, { paddingBottom: end }]} keyboardShouldPersistTaps="handled">
          {status.request ? (
            <Card style={styles.card}>
              <Text style={styles.strong}>{requestedWords(status.request)}</Text>
            </Card>
          ) : null}
          {!status.request && !status.available ? <Muted>{status.unavailableReason ?? TEXT.unavailable}</Muted> : null}

          <List title={TEXT.closes} items={status.closes} />
          <List title={TEXT.leaves} items={status.leaves} />
          <List title={TEXT.happens} items={status.whatHappens} />
          <List title={TEXT.kept} items={status.whatIsKept} />

          {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}

          {status.request ? (
            status.request.cancellable ? (
              <Button label={TEXT.cancelRequest} loading={busy} onPress={() => void change(() => api.delete('/me/account-deletion'), (now) => !now.request)} />
            ) : null
          ) : status.available && fromOwn ? (
            <Text style={styles.strong}>{TEXT.fromOwn}</Text>
          ) : status.available ? (
            <View style={styles.confirm}>
              <Input label={TEXT.type(status.confirmWord)} value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} />
              <Button label={TEXT.send} variant="danger" loading={busy} disabled={!confirmTyped(typed, status.confirmWord)} onPress={() => void askToDelete()} />
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <Card style={styles.card}>
      <Subtitle>{title}</Subtitle>
      {items.map((item) => (
        <Text key={item} style={styles.item}>{item}</Text>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md, paddingBottom: spacing.xl },
  card: { gap: spacing.sm },
  confirm: { gap: spacing.sm },
  item: { color: colors.text, fontSize: typography.size.base, lineHeight: 20 },
  strong: { color: colors.text, fontSize: typography.size.base, fontWeight: '600', lineHeight: 22 },
  error: { color: colors.danger, fontSize: typography.size.base },
});
