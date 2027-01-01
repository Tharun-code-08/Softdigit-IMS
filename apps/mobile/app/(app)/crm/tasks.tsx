import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TaskRow, useAddTask } from '@/components/crm/Tasks';
import { UnsentNotice } from '@/components/crm/UnsentNotice';
import { FilterChips } from '@/components/FilterChips';
import { PagedList } from '@/components/PagedList';
import { Button, Screen } from '@/components/ui';
import { useCrmAccess, useTasks, type TaskView } from '@/hooks/use-crm';
import { spacing } from '@/theme';

const VIEWS: { value: TaskView; label: string }[] = [{ value: 'mine', label: 'For me' }, { value: 'given', label: 'I gave' }, { value: 'all', label: 'All I see' }, { value: 'done', label: 'Done' }];
const NOTHING: Record<TaskView, string> = { mine: 'You have no open task.', given: 'You gave no task that is still open.', all: 'There is no open task.', done: 'You have not finished a task yet.' };

/** Every task, not only those of today. */
export default function TasksScreen() {
  const access = useCrmAccess();
  const insets = useSafeAreaInsets();
  const [view, setView] = useState<TaskView>('mine');
  const list = useTasks(view);
  const task = useAddTask();
  return (
    <Screen style={styles.screen}>
      <FilterChips options={VIEWS} value={view} onChange={(next) => setView(next as TaskView)} />
      <UnsentNotice />
      <PagedList
        key={view}
        list={list}
        renderItem={(one) => <TaskRow task={one} />}
        header={access.write && list.rows.length > 0 ? <Button label="Add task" icon="add" variant="secondary" size="sm" onPress={task.start} /> : undefined}
        failedMessage="Could not load the tasks."
        empty={{ icon: 'checkbox-outline', title: 'No tasks', message: NOTHING[view], ...(access.write ? { actionLabel: 'Add task', onAction: task.start } : {}) }}
        contentContainerStyle={[styles.rows, { paddingBottom: insets.bottom + spacing.xl }]}
      />
      {task.sheet}
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 }, rows: { gap: spacing.sm } });
