import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiErrorMessage } from '@/lib/api-error';
import { useManyDeals, useManyLeads } from '../hooks';
import { StatusForm } from '../lead/StatusDialog';
import type { BatchResult, ManyDeals, ManyLeads, Named, Setup } from '../types';
import { count } from '../words';
import { MOST_AT_ONCE, type Selection } from './selection';

/** The choice that leaves the records with nobody. */
const NOBODY = '*nobody';

type Shared = {
  selection: Selection;
  /** How many fit the filters, over all pages. */
  total: number;
  /** Reads the ids of all that fit, up to the most one action takes. */
  readAll: () => Promise<string[]>;
  /** Who can be given records: everybody for a manager, only themselves for the others. */
  people: Named[];
  manages: boolean;
  /** Seeing every shop is enough to give records away, not to delete them. */
  mayDelete: boolean;
};

/** What is done with the ticked leads. */
export function ManyLeadsBar({ setup, ...shared }: Shared & { setup: Setup | undefined }) {
  const many = useManyLeads();
  const [asking, setAsking] = useState<'status' | 'label' | 'delete' | null>(null);
  const ids = [...shared.selection.chosen];
  const act = useAct(shared.selection, () => setAsking(null));
  const run = (body: Omit<ManyLeads, 'ids'>, said: (done: number) => string) => many.mutate({ ids, ...body }, act(said));
  return (
    <Bar {...shared} one="lead" saving={many.isPending} left={act.left}>
      <GiveTo {...shared} saving={many.isPending} onGive={(ownerId, name) => run({ action: 'give', ownerId }, (done) => (ownerId ? `${count(done, 'lead')} given to ${name}` : `${count(done, 'lead')} put back to the unassigned ones`))} />
      <Button type="button" size="sm" variant="outline" disabled={many.isPending} onClick={() => setAsking('status')}>Status</Button>
      <Button type="button" size="sm" variant="outline" disabled={many.isPending} onClick={() => setAsking('label')}>Label</Button>
      {shared.mayDelete ? <Button type="button" size="sm" variant="outline" disabled={many.isPending} onClick={() => setAsking('delete')}>Delete</Button> : null}
      <Dialog open={asking !== null} onOpenChange={(open) => { if (!open) setAsking(null); }}>
        <DialogContent>
          {asking === 'status' ? (
            <StatusForm title={`Change the status of ${count(ids.length, 'lead')}`} description="A lead that became a customer keeps its status." setup={setup} saving={many.isPending} problem="" onClose={() => setAsking(null)}
              onSave={({ statusKey, reason, name }) => run({ action: 'status', statusKey, reason }, (done) => `${count(done, 'lead')}: the status is ${name} now`)} />
          ) : null}
          {asking === 'label' ? <LabelForm many={ids.length} saving={many.isPending} onClose={() => setAsking(null)} onSave={(label, off) => run({ action: off ? 'unlabel' : 'label', label }, (done) => `${count(done, 'lead')}: label ${off ? 'taken off' : 'added'}`)} /> : null}
          {asking === 'delete' ? <DeleteLeads many={ids.length} saving={many.isPending} onClose={() => setAsking(null)} onDelete={(withDeals) => run({ action: 'delete', withDeals }, (done) => `${count(done, 'lead')} moved to the Bin`)} /> : null}
        </DialogContent>
      </Dialog>
    </Bar>
  );
}

/** What is done with the ticked deals. */
export function ManyDealsBar(shared: Shared) {
  const many = useManyDeals();
  const [deleting, setDeleting] = useState(false);
  const ids = [...shared.selection.chosen];
  const act = useAct(shared.selection, () => setDeleting(false));
  const run = (body: Omit<ManyDeals, 'ids'>, said: (done: number) => string) => many.mutate({ ids, ...body }, act(said));
  return (
    <Bar {...shared} one="deal" saving={many.isPending} left={act.left}>
      <GiveTo {...shared} saving={many.isPending} onGive={(ownerId, name) => run({ action: 'give', ownerId }, (done) => (ownerId ? `${count(done, 'deal')} given to ${name}` : `${count(done, 'deal')} left with nobody`))} />
      {shared.mayDelete ? <Button type="button" size="sm" variant="outline" disabled={many.isPending} onClick={() => setDeleting(true)}>Delete</Button> : null}
      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {count(ids.length, 'deal')}?</DialogTitle>
            <DialogDescription>They wait in the Bin for 30 days and can be restored. A won deal stays.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleting(false)}>Cancel</Button>
            <Button type="button" variant="destructive" loading={many.isPending} onClick={() => run({ action: 'delete' }, (done) => `${count(done, 'deal')} moved to the Bin`)}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Bar>
  );
}

/** What follows an action: what was done is said, and what was not is shown with the reason. */
function useAct(selection: Selection, close: () => void) {
  const [left, setLeft] = useState<BatchResult['skipped'] | null>(null);
  const act = (said: (done: number) => string) => ({
    onSuccess: ({ done, skipped }: BatchResult) => {
      close();
      if (done > 0) toast.success(said(done));
      setLeft(skipped.length > 0 ? skipped : null);
      // What was refused stays ticked, so it can be tried in another way.
      selection.all(skipped.map((one) => one.id));
    },
    onError: (error: unknown) => toast.error(getApiErrorMessage(error, 'Could not change them')),
  });
  return Object.assign(act, { left: { rows: left, close: () => setLeft(null) } });
}

function Bar({ selection, total, readAll, one, saving, left, children }: Shared & { one: string; saving: boolean; left: { rows: BatchResult['skipped'] | null; close: () => void }; children: ReactNode }) {
  const [reading, setReading] = useState(false);
  const many = selection.chosen.size;
  const most = Math.min(total, MOST_AT_ONCE);
  const chooseAll = async () => {
    setReading(true);
    try {
      selection.all(await readAll());
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not read the list'));
    } finally {
      setReading(false);
    }
  };
  return (
    <>
      {many > 0 ? (
        <div role="region" aria-label={`Ticked ${one}s`} className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/60 px-3 py-2 text-sm">
          <span role="status">{many.toLocaleString('en-IN')} chosen</span>
          {many < most ? <Button type="button" size="sm" variant="ghost" loading={reading} disabled={saving} onClick={() => void chooseAll()}>{total > MOST_AT_ONCE ? `Choose the first ${MOST_AT_ONCE} of ${total.toLocaleString('en-IN')}` : `Choose all ${total}`}</Button> : null}
          {children}
          <Button type="button" size="sm" variant="ghost" className="sm:ml-auto" disabled={saving} onClick={selection.clear}>Clear</Button>
          {many > MOST_AT_ONCE ? <p className="w-full text-destructive">At most {MOST_AT_ONCE} at once.</p> : <p className="w-full text-xs text-muted-foreground">{saving ? 'This can take a minute for many.' : 'Automations do not start from a change made here.'}</p>}
        </div>
      ) : null}
      <Dialog open={left.rows !== null} onOpenChange={(open) => { if (!open) left.close(); }}>
        <DialogContent>{left.rows ? <Left rows={left.rows} one={one} onClose={left.close} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

const NAMED = 10;
/** The records that were not changed, under the reason. */
function Left({ rows, one, onClose }: { rows: BatchResult['skipped']; one: string; onClose: () => void }) {
  const by = new Map<string, string[]>();
  for (const { reason, name } of rows) by.set(reason, [...(by.get(reason) ?? []), name ?? `A ${one} that is gone or not yours`]);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{count(rows.length, one)} not changed</DialogTitle>
        <DialogDescription>These stay ticked, so you can try something else with them.</DialogDescription>
      </DialogHeader>
      <ul className="max-h-80 space-y-3 overflow-y-auto text-sm">
        {[...by].map(([reason, names]) => (
          <li key={reason}><span className="font-medium">{reason}</span><span className="block text-muted-foreground">{names.slice(0, NAMED).join(', ')}{names.length > NAMED ? ` and ${names.length - NAMED} more` : ''}</span></li>
        ))}
      </ul>
      <DialogFooter><Button type="button" onClick={onClose}>OK</Button></DialogFooter>
    </>
  );
}

function GiveTo({ people, manages, saving, onGive }: Pick<Shared, 'people' | 'manages'> & { saving: boolean; onGive: (ownerId: string | null, name: string) => void }) {
  const options = [...people.map((one) => ({ value: one.id, label: one.name })), ...(manages ? [{ value: NOBODY, label: 'Nobody' }] : [])];
  return (
    <ChoiceSelect aria-label="Give to" className="w-40" value="" emptyLabel="Give to…" disabled={saving || options.length === 0} options={options}
      onValueChange={(value) => { if (value) onGive(value === NOBODY ? null : value, people.find((one) => one.id === value)?.name ?? ''); }} />
  );
}

function LabelForm({ many, saving, onSave, onClose }: { many: number; saving: boolean; onSave: (label: string, off: boolean) => void; onClose: () => void }) {
  const id = useId();
  const [label, setLabel] = useState('');
  const [problem, setProblem] = useState('');
  const save = (off: boolean) => {
    setProblem(label.trim() ? '' : 'Type the label');
    if (label.trim()) onSave(label.trim(), off);
  };
  return (
    <form className="space-y-4" noValidate onSubmit={(event: FormEvent) => { event.preventDefault(); save(false); }}>
      <DialogHeader>
        <DialogTitle>Label {count(many, 'lead')}</DialogTitle>
        <DialogDescription>A label is a word of your own, such as Exhibition.</DialogDescription>
      </DialogHeader>
      <div className="space-y-1.5"><Label htmlFor={id}>Label</Label><Input id={id} value={label} maxLength={40} onChange={(event) => setLabel(event.target.value)} /></div>
      <FormErrorBanner message={problem} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="button" variant="outline" disabled={saving} onClick={() => save(true)}>Take off</Button>
        <Button type="submit" loading={saving}>Add label</Button>
      </DialogFooter>
    </form>
  );
}

function DeleteLeads({ many, saving, onDelete, onClose }: { many: number; saving: boolean; onDelete: (withDeals: boolean) => void; onClose: () => void }) {
  const [withDeals, setWithDeals] = useState(false);
  return (
    <div className="space-y-4">
      <DialogHeader>
        <DialogTitle>Delete {count(many, 'lead')}?</DialogTitle>
        <DialogDescription>They wait in the Bin for 30 days and can be restored. The people and their chats stay. A lead that became a customer or has a won deal is not deleted.</DialogDescription>
      </DialogHeader>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={withDeals} onChange={(event) => setWithDeals(event.target.checked)} /><span>Delete their open deals too. Without this, leads with an open deal stay.</span></label>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="button" variant="destructive" loading={saving} onClick={() => onDelete(withDeals)}>Delete</Button>
      </DialogFooter>
    </div>
  );
}
