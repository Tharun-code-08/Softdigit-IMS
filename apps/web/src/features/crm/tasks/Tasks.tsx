import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { EmptyState, FormErrorBanner, QueryErrorLine, QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Calendar, Plus } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { useCrmAccess } from '../access';
import { Chips, Due, Panel } from '../components/bits';
import { FollowUpField } from '../components/FollowUpField';
import { isGivenAway } from '../hooks';
import type { Task, TaskOf, TaskRepeat } from '../types';
import { dayFromToday, fromMoment, plannedFor, toMoment, whenText } from '../when';
import { useAddTask, useChangeTask, useRemoveTask, useStaff, useTasks } from './hooks';

const REPEAT: Record<TaskRepeat, string> = { NONE: 'Once', DAILY: 'Every day', WEEKLY: 'Every week', MONTHLY: 'Every month' };
const PAGE = { lead: 'leads', deal: 'deals', person: 'people', company: 'organisations' } as const;

/** One task: ticked off here, and changed by opening it. */
export function TaskRow({ task }: { task: Task }) {
  const access = useCrmAccess();
  const change = useChangeTask();
  const [open, setOpen] = useState(false);
  const done = task.doneAt !== null;
  const other = task.assignee && task.assignee.id !== access.userId ? `For ${task.assignee.name}` : task.createdBy && task.createdBy.id !== access.userId ? `From ${task.createdBy.name}` : '';
  const tick = () => change.mutate({ id: task.id, done: !done }, {
    onSuccess: () => toast.success(done ? 'Open again' : task.repeat === 'NONE' ? 'Done' : 'Done. It comes again.'),
    onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save')),
  });
  return (
    <li className="flex items-start gap-3 py-2 text-sm first:pt-0 last:pb-0">
      {access.write ? <input type="checkbox" className="mt-0.5 h-4 w-4" aria-label={`Done: ${task.title}`} checked={done} disabled={change.isPending} onChange={tick} /> : null}
      <div className="min-w-0 flex-1">
        <p className={cn('font-medium wrap-anywhere', done && 'text-muted-foreground line-through')}>{task.title}</p>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
          {done ? <span>Done {whenText(task.doneAt!)}</span> : <Due at={task.dueAt} />}
          {task.repeat === 'NONE' ? null : <span>{REPEAT[task.repeat]}</span>}
          {task.about ? <Link to={`/crm/${PAGE[task.about.kind]}/${task.about.id}`} className="text-primary hover:underline">{task.about.name}</Link> : null}
          {other ? <span>{other}</span> : null}
        </p>
        {task.note ? <p className="whitespace-pre-line text-muted-foreground wrap-anywhere">{task.note}</p> : null}
      </div>
      {access.write && !done ? <Button type="button" size="sm" variant="ghost" aria-label={`Change ${task.title}`} onClick={() => setOpen(true)}>Change</Button> : null}
      {open ? <TaskDialog task={task} shopId={task.shop.id} onClose={() => setOpen(false)} /> : null}
    </li>
  );
}

/** Adds a task, or changes one. `of` is the record it hangs on. */
export function TaskDialog({ task, of, shopId, onClose }: { task?: Task; of?: TaskOf; shopId: string | null; onClose: () => void }) {
  const id = useId();
  const access = useCrmAccess();
  const [add, change, remove] = [useAddTask(), useChangeTask(), useRemoveTask()];
  const [title, setTitle] = useState(task?.title ?? '');
  const [note, setNote] = useState(task?.note ?? '');
  const [when, setWhen] = useState(() => (task ? fromMoment(task.dueAt) : plannedFor(dayFromToday(1))));
  const [repeat, setRepeat] = useState<TaskRepeat>(task?.repeat ?? 'NONE');
  const [shop, setShop] = useState(shopId ?? '');
  const [assignee, setAssignee] = useState(task?.assignee?.id ?? access.userId);
  const [problem, setProblem] = useState('');
  const staff = useStaff(shop || null);
  const saving = add.isPending || change.isPending || remove.isPending;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const dueAt = toMoment(when);
    const moved = !task || dueAt !== toMoment(fromMoment(task.dueAt));
    const wrong = !title.trim() ? 'Type what is to be done' : !shop ? 'Choose a shop' : !dueAt ? 'Choose a date and a time' : moved && new Date(dueAt) <= new Date() ? 'Choose a time that is still to come' : null;
    setProblem(wrong ?? '');
    if (wrong || !dueAt) return;
    try {
      if (task) {
        const saved = await change.mutateAsync({
          id: task.id, ...(title.trim() === task.title ? {} : { title: title.trim() }), ...(note.trim() === (task.note ?? '') ? {} : { note: note.trim() || null }),
          ...(moved ? { dueAt } : {}), ...(repeat === task.repeat ? {} : { repeat }), ...(assignee === task.assignee?.id ? {} : { assigneeId: assignee }),
        });
        toast.success(isGivenAway(saved) ? 'The task was given away. You no longer see it.' : 'Task saved');
      } else {
        await add.mutateAsync({ title: title.trim(), ...(note.trim() ? { note: note.trim() } : {}), dueAt, repeat, assigneeId: assignee, ...(of ?? { shopId: shop }) });
        toast.success('Task added');
      }
      onClose();
    } catch (error) {
      setProblem(getApiErrorMessage(error, 'Could not save the task'));
    }
  };
  const drop = () => remove.mutate(task!.id, { onSuccess: () => { toast.success('Task deleted'); onClose(); }, onError: (error) => setProblem(getApiErrorMessage(error, 'Could not delete the task')) });

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <form className="space-y-4" noValidate onSubmit={(event) => void save(event)}>
          <DialogHeader>
            <DialogTitle>{task ? 'Change the task' : 'Add a task'}</DialogTitle>
            <DialogDescription>{task ? 'Its time, and who does it.' : 'Any work to be done by a day. To get back to a lead, plan a follow-up on the lead.'}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5"><Label htmlFor={`${id}-title`}>What is to be done?</Label><Input id={`${id}-title`} maxLength={200} autoFocus autoComplete="off" value={title} onChange={(event) => setTitle(event.target.value)} /></div>
          <FollowUpField label="By when?" optional={false} value={when} onChange={setWhen} />
          <div className="grid gap-3 sm:grid-cols-2">
            {!task && !of && access.shops.length > 1 ? (
              <div className="space-y-1.5"><Label htmlFor={`${id}-shop`}>Shop</Label><ChoiceSelect id={`${id}-shop`} value={shop} onValueChange={(next) => { setShop(next); setAssignee(access.userId); }} options={access.shops.map((one) => ({ value: one.id, label: one.name }))} /></div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-who`}>Who does it?</Label>
              {staff.isError ? <QueryErrorLine error={staff.error} what="people of this shop" /> : (
                <ChoiceSelect id={`${id}-who`} value={assignee} disabled={staff.isPending} onValueChange={setAssignee}
                  options={[{ value: access.userId, label: 'Me' }, ...(staff.data ?? []).filter((one) => one.id !== access.userId).map((one) => ({ value: one.id, label: one.name }))]} />
              )}
            </div>
            <div className="space-y-1.5"><Label htmlFor={`${id}-repeat`}>How often?</Label><ChoiceSelect id={`${id}-repeat`} value={repeat} onValueChange={(next) => setRepeat(next as TaskRepeat)} options={Object.entries(REPEAT).map(([value, label]) => ({ value, label }))} /></div>
          </div>
          <div className="space-y-1.5"><Label htmlFor={`${id}-note`}>Note</Label><Textarea id={`${id}-note`} maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} /></div>
          <FormErrorBanner message={problem} />
          <DialogFooter>
            {task?.mayDelete ? <Button type="button" variant="ghost" disabled={saving} onClick={drop}>Delete</Button> : null}
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={saving}>{task ? 'Save' : 'Add task'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const List = ({ tasks }: { tasks: Task[] }) => <ul className="divide-y divide-border">{tasks.map((task) => <TaskRow key={task.id} task={task} />)}</ul>;

/** The tasks that hang on one record. */
export function TasksCard({ of, shopId }: { of: TaskOf; shopId: string | null }) {
  const access = useCrmAccess();
  const [adding, setAdding] = useState(false);
  const [done, setDone] = useState(false);
  const tasks = useTasks({ of: 'all', ...of, done, limit: 100 });
  // A record that waits in the company list has nobody yet who could do it.
  const mayAdd = access.write && shopId !== null;
  return (
    <Panel title="Tasks" action={(
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="ghost" aria-pressed={done} onClick={() => setDone(!done)}>{done ? 'Show open' : 'Show done'}</Button>
        {mayAdd ? <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>Add task</Button> : null}
      </div>
    )}>
      {tasks.isError ? <QueryErrorLine error={tasks.error} what="tasks" /> : tasks.data?.items.length ? <List tasks={tasks.data.items} /> : <p className="text-sm text-muted-foreground">{tasks.isPending ? 'Loading…' : done ? 'Nothing is done yet.' : 'No open task.'}</p>}
      {adding ? <TaskDialog of={of} shopId={shopId} onClose={() => setAdding(false)} /> : null}
    </Panel>
  );
}

const WHOSE = [{ value: 'mine', label: 'For me' }, { value: 'given', label: 'I gave' }, { value: 'all', label: 'All I see' }, { value: 'done', label: 'Done' }] as const;
type Whose = (typeof WHOSE)[number]['value'];
const NOTHING: Record<Whose, string> = { mine: 'You have no open task.', given: 'You gave no task that is still open.', all: 'There is no open task.', done: 'You have not finished a task yet.' };
const AT_ONCE = 50;

/** Every task, not only those of today. */
export function AllTasks() {
  const access = useCrmAccess();
  const [whose, setWhose] = useState<Whose>('mine');
  const [limit, setLimit] = useState(AT_ONCE);
  const tasks = useTasks({ of: whose === 'done' ? 'mine' : whose, done: whose === 'done', limit });
  return (
    <div className="max-w-2xl space-y-4">
      <Chips label="Which tasks" quiet options={WHOSE} value={whose} onChange={(next) => { setWhose(next); setLimit(AT_ONCE); }} />
      <QueryState query={tasks} what="tasks" rows={5} cols={1} isEmpty={(data) => data.items.length === 0} empty={<EmptyState icon={Calendar} title="No tasks" description={NOTHING[whose]} action={access.write ? <AddTask /> : undefined} />}>
        {(data) => (
          <>
            <div className="rounded-xl border border-border bg-card p-4"><List tasks={data.items} /></div>
            {data.total > data.items.length ? (limit < 100 ? <Button type="button" variant="outline" onClick={() => setLimit(100)}>Show more</Button> : <p className="text-sm text-muted-foreground">The first 100 of {data.total} are shown.</p>) : null}
          </>
        )}
      </QueryState>
    </div>
  );
}

/** A task that hangs on nothing. */
export function AddTask() {
  const access = useCrmAccess();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}><Plus aria-hidden="true" /> Add task</Button>
      {open ? <TaskDialog shopId={access.homeShopId} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
