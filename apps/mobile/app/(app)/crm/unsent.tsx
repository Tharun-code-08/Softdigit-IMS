import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { Buttons, Panel, Words } from '@/components/crm/bits';
import { confirmAction } from '@/components/ConfirmSheet';
import { Badge, Button, EmptyState, Muted, Screen } from '@/components/ui';
import { showToast } from '@/components/Toast';
import { useUnsentSteps } from '@/hooks/use-crm-steps';
import { leadPage } from '@/lib/crm/crm-links';
import { crmSteps, sendStepAgain, syncCrmSteps } from '@/lib/crm/send-steps';
import { stepTitle, type Step } from '@/lib/crm/steps';
import { whenText } from '@/lib/crm/when';
import { useIsOnline } from '@/lib/network';
import { spacing } from '@/theme';

/** What this person did in the CRM without a connection, and what the server did not accept. */
export default function UnsentScreen() {
  const rows = useUnsentSteps().data ?? [];
  const online = useIsOnline();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (what: string, work: () => Promise<unknown>) => {
    setBusy(what);
    try {
      await work();
    } catch {
      showToast('Could not send it now. It is still kept on this phone.', 'error');
    } finally {
      setBusy(null);
    }
  };
  const remove = async (row: Step) => {
    const sure = await confirmAction({ title: 'Delete this?', message: `${stepTitle(row)}. ${row.unanswered ? 'The server may have it already: look there first.' : 'It is not saved anywhere else.'}`, confirmLabel: 'Delete', tone: 'danger', icon: 'trash-outline' });
    if (sure) await run(row.id, () => crmSteps.removeWhere((one) => one.id === row.id));
  };
  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        {rows.length === 0 ? <EmptyState icon="cloud-done-outline" message="Everything you did on this phone is sent." /> : (
          <>
            <Muted>{online ? 'These go by themselves. Each is done once, also when it is sent twice.' : 'You are offline. These go by themselves once you are back online.'}</Muted>
            <Button label="Send now" size="sm" loading={busy === 'all'} disabled={busy !== null || !online} onPress={() => void run('all', syncCrmSteps)} />
          </>
        )}
        {rows.map((row) => (
          <Panel key={row.id} title={stepTitle(row)} action={<Badge label={row.state === 'conflict' ? 'Not accepted' : 'Waiting'} tone={row.state === 'conflict' ? 'danger' : 'warning'} />}>
            <Muted>{whenText(new Date(row.savedAt).toISOString())}</Muted>
            {typeof row.body.note === 'string' ? <Words>{row.body.note}</Words> : null}
            {row.error && row.state === 'conflict' ? <Words tone="late">{row.error}</Words> : null}
            <Buttons>
              {row.leadId ? <Button label="Open the lead" variant="secondary" size="sm" fullWidth={false} onPress={() => router.push(leadPage(row.leadId!) as Href)} /> : null}
              {row.state === 'conflict' ? <Button label="Send again" variant="secondary" size="sm" fullWidth={false} loading={busy === row.id} disabled={busy !== null || !online} onPress={() => void run(row.id, () => sendStepAgain(row.id))} /> : null}
              <Button label="Delete" variant="ghost" size="sm" fullWidth={false} disabled={busy !== null} onPress={() => void remove(row)} />
            </Buttons>
          </Panel>
        ))}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({ content: { gap: spacing.sm, paddingBottom: spacing['2xl'] } });
