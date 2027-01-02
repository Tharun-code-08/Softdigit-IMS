import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Buttons, CrmSheet, Panel, Words } from '@/components/crm/bits';
import { PlanField } from '@/components/crm/PlanField';
import { SelectField } from '@/components/SelectField';
import { Button, Input, Muted } from '@/components/ui';
import { useCrmAccess, useStaff, useTasks } from '@/hooks/use-crm';
import { useTakeStep } from '@/hooks/use-crm-steps';
import { dealPage, leadPage } from '@/lib/crm/crm-links';
import type { Task, TaskRepeat } from '@/lib/crm/types';
import { dayFromToday, isOverdue, planProblem, plannedFor, toMoment, whenText } from '@/lib/crm/when';
import { REPEAT } from '@/lib/crm/words';
import { haptics } from '@/lib/haptics';
import { colors, radius, spacing } from '@/theme';

/** The page of what a task hangs on, when this app has one. */
const pageOf = (about: Task['about']): string | null => (about?.kind === 'lead' ? leadPage(about.id) : about?.kind === 'deal' ? dealPage(about.id) : null);

/** One task, ticked off here. */
export function TaskRow({ task, inPanel = false }: { task: Task; inPanel?: boolean }) {
  const access = useCrmAccess();
  const step = useTakeStep();
  const done = task.doneAt !== null;
  const page = pageOf(task.about);
  const other = task.assignee && task.assignee.id !== access.userId ? `For ${task.assignee.name}` : task.createdBy && task.createdBy.id !== access.userId ? `From ${task.createdBy.name}` : '';
  const late = !done && isOverdue(task.dueAt);
  const tick = async () => {
    haptics.tap();
    const saved = done ? 'Open again' : task.repeat === 'NONE' ? 'Done' : 'Done. It comes again.';
    await step.take({ kind: 'task-change', about: task.title, method: 'patch', path: `/crm/tasks/${task.id}`, body: { done: !done } }, { saved });
  };
  return (
    <View style={[styles.row, !inPanel && styles.card]}>
      <Pressable onPress={() => void tick()} disabled={!access.write || step.busy} hitSlop={8} style={styles.tick} accessibilityRole="checkbox" accessibilityState={{ checked: done, busy: step.busy, disabled: !access.write }} accessibilityLabel={`Done: ${task.title}`}>
        <Ionicons name={done ? 'checkbox' : 'square-outline'} size={26} color={done ? colors.primary : colors.muted} />
      </Pressable>
      <View style={styles.main}>
        <Words tone="strong">{task.title}</Words>
        <Words tone={late ? 'late' : 'muted'}>{[done ? `Done ${whenText(task.doneAt!)}` : whenText(task.dueAt), task.repeat === 'NONE' ? '' : REPEAT[task.repeat], other].filter(Boolean).join(' · ')}</Words>
        {task.note ? <Words tone="muted">{task.note}</Words> : null}
        {task.about && !inPanel ? (
          page ? <Pressable onPress={() => router.push(page as Href)} style={styles.about} accessibilityRole="link"><Words>{task.about.name}</Words></Pressable> : <Words tone="muted">{task.about.name}</Words>
        ) : null}
        {step.problem ? <Words tone="wrong">{step.problem}</Words> : null}
      </View>
    </View>
  );
}

/** Adds a task. `of` is the record it hangs on, which gives it its shop. */
export function TaskSheet({ of, shopId, onClose }: { of?: { leadId: string } | { dealId: string }; shopId?: string; onClose: () => void }) {
  const access = useCrmAccess();
  const step = useTakeStep();
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [when, setWhen] = useState(() => plannedFor(dayFromToday(1)));
  const [repeat, setRepeat] = useState<TaskRepeat>('NONE');
  const [chosenShop, setChosenShop] = useState<string | null>(null);
  const shop = shopId ?? chosenShop ?? access.homeShopId;
  const [assignee, setAssignee] = useState('');
  // Without a connection the list of colleagues is not there: the task is for the person themselves then.
  const staff = useStaff(shop).data ?? [];
  const save = async () => {
    const wrong = !title.trim() ? 'Type what is to be done' : !of && !shop ? 'Choose a shop' : planProblem(when, { needed: true });
    if (wrong) return step.setProblem(wrong);
    const body = { title: title.trim(), note: note.trim() || undefined, dueAt: toMoment(when), repeat, ...(assignee ? { assigneeId: assignee } : {}), ...(of ?? { shopId: shop }) };
    if (await step.take({ kind: 'task', about: title.trim(), ...(of && 'leadId' in of ? { leadId: of.leadId } : {}), method: 'post', path: '/crm/tasks', body }, { saved: 'Task added' })) onClose();
  };
  return (
    <CrmSheet title="Add a task" subtitle="Any work to be done by a day. To get back to a lead, plan a follow-up on the lead." busy={step.busy} problem={step.problem ?? undefined} onClose={onClose}
      footer={<><Button label="Go back" variant="secondary" size="sm" disabled={step.busy} onPress={onClose} /><Button label="Add task" size="sm" loading={step.busy} onPress={() => void save()} /></>}>
      <Input label="What is to be done?" value={title} onChangeText={setTitle} maxLength={200} />
      <PlanField label="By when?" optional={false} value={when} onChange={setWhen} />
      {!shopId && access.shops.length > 1 ? <SelectField label="Shop" value={shop} onChange={(next) => { setChosenShop(next); setAssignee(''); }} options={access.shops.map((one) => ({ value: one.id, label: one.name }))} /> : null}
      <SelectField label="Who does it?" value={assignee} onChange={setAssignee} options={[{ value: '', label: 'Me' }, ...staff.filter((one) => one.id !== access.userId).map((one) => ({ value: one.id, label: one.name }))]} />
      <SelectField label="How often?" value={repeat} onChange={(next) => setRepeat(next as TaskRepeat)} options={Object.entries(REPEAT).map(([value, label]) => ({ value, label }))} />
      <Input label="Note" value={note} onChangeText={setNote} maxLength={1000} multiline />
    </CrmSheet>
  );
}

/** The open tasks of one lead or deal. `shopId` is missing while a lead waits in the company list: nobody could do it yet. */
export function TasksPanel({ of, shopId }: { of: { leadId: string } | { dealId: string }; shopId: string | undefined }) {
  const access = useCrmAccess();
  const tasks = useTasks('all', of);
  const [adding, setAdding] = useState(false);
  return (
    <Panel title="Tasks" action={access.write && shopId ? <Button label="Add task" variant="ghost" size="sm" fullWidth={false} onPress={() => setAdding(true)} /> : undefined}>
      {tasks.rows.map((task) => <TaskRow key={task.id} task={task} inPanel />)}
      {tasks.view === 'empty' ? <Muted>No open task.</Muted> : tasks.view === 'loading' ? <Muted>Loading…</Muted> : null}
      {tasks.view === 'error' ? <Retry what="tasks" onPress={tasks.refresh} /> : null}
      {tasks.hasMore ? <Button label="Show more" variant="ghost" size="sm" loading={tasks.loadingMore} onPress={tasks.retryMore} /> : null}
      {adding && shopId ? <TaskSheet of={of} shopId={shopId} onClose={() => setAdding(false)} /> : null}
    </Panel>
  );
}

/** One part of a page did not load: the rest of the page stays. */
export function Retry({ what, onPress }: { what: string; onPress: () => void }) {
  return (
    <View>
      <Muted>{`Could not load the ${what}.`}</Muted>
      <Buttons><Button label="Try again" variant="secondary" size="sm" fullWidth={false} onPress={onPress} /></Buttons>
    </View>
  );
}

/** For the pages that add one from their top. */
export function useAddTask() {
  const [open, setOpen] = useState(false);
  return { start: () => setOpen(true), sheet: open ? <TaskSheet onClose={() => setOpen(false)} /> : null };
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, paddingVertical: spacing.sm },
  card: { padding: spacing.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  tick: { width: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
  main: { flex: 1, gap: 2 },
  about: { minHeight: 48, justifyContent: 'center' },
});
