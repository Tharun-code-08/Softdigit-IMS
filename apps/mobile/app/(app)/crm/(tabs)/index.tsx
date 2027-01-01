import type { ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { AppBar } from '@/components/AppBar';
import { LeadRow } from '@/components/crm/rows';
import { TaskRow, useAddTask } from '@/components/crm/Tasks';
import { UnsentNotice } from '@/components/crm/UnsentNotice';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { StaleNotice } from '@/components/StaleNotice';
import { Button, EmptyState, Muted, Screen, Subtitle } from '@/components/ui';
import { useCrmAccess, useCrmSetup, useMyDay } from '@/hooks/use-crm';
import { getApiErrorMessage } from '@/lib/api-error';
import type { PlannedLead } from '@/lib/crm/types';
import { agoText, isOverdue, longToday, timeText, whenText } from '@/lib/crm/when';
import { sourceName } from '@/lib/crm/words';
import { colors, spacing } from '@/theme';

/** The person's own list for today: who to get back to, what else is to be done, and the leads they got that nobody called yet. */
export default function MyDayScreen() {
  const access = useCrmAccess();
  const day = useMyDay();
  const { doc } = useCrmSetup();
  const task = useAddTask();
  const data = day.data;
  const isEmpty = data && data.overdue.length + data.today.length + data.fresh.length + data.tasks.overdue.length + data.tasks.today.length === 0;

  const planned = (lead: PlannedLead) => {
    const at = lead.followUp?.dueAt ?? lead.nextFollowUpAt;
    const late = at !== null && isOverdue(at);
    return <LeadRow key={lead.id} lead={lead} doc={doc} when={at ? (late ? whenText(at) : timeText(at)) : ''} late={late} text={lead.followUp?.body || lead.need} />;
  };

  return (
    <Screen style={styles.screen}>
      <AppBar title="My day" subtitle={longToday()} app="crm" />
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={day.isRefetching} onRefresh={() => void day.refetch()} tintColor={colors.primary} />}>
        {access.write ? (
          <View style={styles.buttons}>
            <Button label="Add lead" icon="person-add-outline" size="sm" fullWidth={false} onPress={() => router.push('/crm/lead-new' as Href)} />
            <Button label="Add task" icon="checkbox-outline" variant="secondary" size="sm" fullWidth={false} onPress={task.start} />
          </View>
        ) : null}
        <UnsentNotice />
        {day.isError && data ? <StaleNotice onRetry={() => void day.refetch()} /> : null}
        {!data ? (day.isError ? <ErrorState message={getApiErrorMessage(day.error, 'Could not load your day.')} onRetry={() => void day.refetch()} /> : <DetailSkeleton />) : null}
        {isEmpty ? <EmptyState icon="today-outline" title="Nothing planned for today" message="Follow-ups you plan, tasks and new leads you get show here." actionLabel="See unassigned leads" onAction={() => router.push('/crm/leads?view=unassigned' as Href)} /> : null}
        {data ? (
          <>
            <Group title="Late">{[...data.overdue.map(planned), ...data.tasks.overdue.map((one) => <TaskRow key={one.id} task={one} />)]}</Group>
            <Group title="Today">{[...data.today.map(planned), ...data.tasks.today.map((one) => <TaskRow key={one.id} task={one} />)]}</Group>
            <Group title="New for you">{data.fresh.map((lead) => <LeadRow key={lead.id} lead={lead} doc={doc} when={[agoText(lead.createdAt), sourceName(doc, lead.sourceKey).toLowerCase()].filter(Boolean).join(', ')} late={false} />)}</Group>
          </>
        ) : null}
        <Button label="All tasks" variant="ghost" size="sm" onPress={() => router.push('/crm/tasks' as Href)} />
      </ScrollView>
      {task.sheet}
    </Screen>
  );
}

function Group({ title, children }: { title: string; children: ReactNode[] }) {
  if (children.length === 0) return null;
  return (
    <View style={styles.group}>
      <View style={styles.title}>
        <Subtitle style={styles.subtitle}>{title}</Subtitle>
        <Muted>{String(children.length)}</Muted>
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, gap: spacing.md, paddingBottom: spacing['2xl'] },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  group: { gap: spacing.sm },
  title: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  subtitle: { marginTop: 0, marginBottom: 0 },
});
